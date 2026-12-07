/**
 * @file src/hamta/HamtaCtcEvidenceProvider.ts
 * @description Standalone Engine 2 (HAMTA) CTC Acoustic Evidence Provider.
 *
 * Strictly isolated from Engine 1 (SHAHAB ASR worker lifecycle & recognition decoders):
 *  - Kaiser-windowed sinc anti-aliased 16 kHz resampler + NeMo-compatible 80-bin Slaney Log-Mel frontend
 *  - Standard Sherpa / NeMo `tokens.txt` vocabulary & blank-ID parser (`CHAR_CTC` / `BPE_SUBWORD_CTC`)
 *  - Strict ONNX CTC model contract validator rejecting Zipformer/RNN-T encoder/decoder graphs
 *  - Chunked long-audio WASM inference with AbortSignal and deterministic `tensor.dispose()`
 *  - Validated JSON `CtcLogProbEvidence` loader for pre-computed companion/server posteriors
 */

import * as ort from 'onnxruntime-web';
import type { CtcLogProbEvidence } from './HamtaAlignmentEngine.ts';

export const NEMO_SAMPLE_RATE_HZ = 16_000;
export const NEMO_N_FFT = 512;
export const NEMO_WIN_LENGTH = 400; // 25ms @ 16kHz
export const NEMO_HOP_LENGTH = 160; // 10ms @ 16kHz
export const NEMO_N_MELS = 80;
export const NEMO_PREEMPH = 0.97;
export const NEMO_LOG_GUARD = 2 ** -24;
export const NEMO_DEFAULT_SUBSAMPLING = 8;

export interface NemoLogMelFeatures {
  readonly data: Float32Array; // Row-major [1, 80, T]
  readonly batch: 1;
  readonly melBins: 80;
  readonly frameCount: number;
  readonly audioDurationSec: number;
}

export interface ParsedTokensVocab {
  readonly vocabSize: number;
  readonly blankId: number;
  readonly unkId: number;
  readonly vocabKind: 'CHAR_CTC' | 'BPE_SUBWORD_CTC' | 'UNKNOWN';
  readonly multiCharTokenCount: number;
  readonly idToToken: ReadonlyMap<number, string>;
  readonly tokenToId: ReadonlyMap<string, number>;
  /** Single-character map ready for `CtcLogProbEvidence.charToVocabId` */
  readonly charToVocabId: ReadonlyMap<string, number>;
}

export type OnnxCtcInputLayout = 'NCHW_MEL_80_T' | 'NTC_MEL_T_80' | 'RAW_WAVEFORM_1D';

export interface HamtaCtcModelCompatibilityReport {
  readonly compatible: boolean;
  readonly inputName: string | null;
  readonly lengthInputName: string | null;
  readonly outputName: string | null;
  readonly inputLayout: OnnxCtcInputLayout;
  readonly outputVocabDim: number | null;
  readonly warnings: readonly string[];
  readonly errors: readonly string[];
}

export interface OnnxSessionLike {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  readonly inputMetadata?: unknown;
  readonly outputMetadata?: unknown;
  run(feeds: Record<string, ort.Tensor>): Promise<Record<string, ort.Tensor>>;
  release?: () => Promise<void>;
}

function hzToMelSlaney(hz: number): number {
  const fMin = 0.0;
  const fSp = 200.0 / 3.0;
  const minLogHz = 1000.0;
  const minLogMel = (minLogHz - fMin) / fSp;
  const logstep = Math.log(6.4) / 27.0;
  if (hz >= minLogHz) {
    return minLogMel + Math.log(Math.max(hz, 1e-10) / minLogHz) / logstep;
  }
  return (hz - fMin) / fSp;
}

function melToHzSlaney(mels: number): number {
  const fMin = 0.0;
  const fSp = 200.0 / 3.0;
  const minLogHz = 1000.0;
  const minLogMel = (minLogHz - fMin) / fSp;
  const logstep = Math.log(6.4) / 27.0;
  if (mels >= minLogMel) {
    return minLogHz * Math.exp(logstep * (mels - minLogMel));
  }
  return fMin + fSp * mels;
}

let cachedMelFilterbank: Float32Array | null = null;
let cachedHannCenteredWindow: Float32Array | null = null;

/**
 * Builds Slaney-normalized 80-bin mel filterbank (`[80, 257]`) matching librosa / NeMo FilterbankFeatures.
 */
export function buildNemoMelFilterbank(
  sr = NEMO_SAMPLE_RATE_HZ,
  nFft = NEMO_N_FFT,
  nMels = NEMO_N_MELS,
): Float32Array {
  if (sr === NEMO_SAMPLE_RATE_HZ && nFft === NEMO_N_FFT && nMels === NEMO_N_MELS && cachedMelFilterbank) {
    return cachedMelFilterbank;
  }

  const nFreqs = 1 + Math.floor(nFft / 2);
  const fMax = sr / 2.0;
  const fftFreqs = new Float64Array(nFreqs);
  for (let i = 0; i < nFreqs; i++) {
    fftFreqs[i] = (i * fMax) / (nFreqs - 1);
  }

  const melMin = hzToMelSlaney(0.0);
  const melMax = hzToMelSlaney(fMax);
  const hzPts = new Float64Array(nMels + 2);
  for (let i = 0; i < nMels + 2; i++) {
    const m = melMin + ((melMax - melMin) * i) / (nMels + 1);
    hzPts[i] = melToHzSlaney(m);
  }

  const fb = new Float32Array(nMels * nFreqs);
  for (let m = 0; m < nMels; m++) {
    const left = hzPts[m];
    const center = hzPts[m + 1];
    const right = hzPts[m + 2];
    const enorm = 2.0 / Math.max(right - left, 1e-12);
    const rowOffset = m * nFreqs;
    for (let k = 0; k < nFreqs; k++) {
      const f = fftFreqs[k];
      const lower = (f - left) / Math.max(center - left, 1e-12);
      const upper = (right - f) / Math.max(right - center, 1e-12);
      fb[rowOffset + k] = Math.max(0.0, Math.min(lower, upper)) * enorm;
    }
  }

  if (sr === NEMO_SAMPLE_RATE_HZ && nFft === NEMO_N_FFT && nMels === NEMO_N_MELS) {
    cachedMelFilterbank = fb;
  }
  return fb;
}

function getCenteredPeriodicHannWindow(): Float32Array {
  if (cachedHannCenteredWindow) return cachedHannCenteredWindow;
  const win = new Float32Array(NEMO_N_FFT);
  const startW = Math.floor((NEMO_N_FFT - NEMO_WIN_LENGTH) / 2);
  for (let n = 0; n < NEMO_WIN_LENGTH; n++) {
    win[startW + n] = 0.5 - 0.5 * Math.cos((2.0 * Math.PI * n) / NEMO_WIN_LENGTH);
  }
  cachedHannCenteredWindow = win;
  return win;
}

/**
 * In-place iterative Cooley-Tukey radix-2 FFT for N = 512 (power of 2).
 */
function fft512InPlace(real: Float64Array, imag: Float64Array): void {
  const n = 512;
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    while ((j & bit) !== 0) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = real[i];
      const ti = imag[i];
      real[i] = real[j];
      imag[i] = imag[j];
      real[j] = tr;
      imag[j] = ti;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (-2.0 * Math.PI) / len;
    const wLenR = Math.cos(angle);
    const wLenI = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wR = 1.0;
      let wI = 0.0;
      for (let k = 0; k < half; k++) {
        const uIdx = i + k;
        const vIdx = uIdx + half;
        const vR = real[vIdx] * wR - imag[vIdx] * wI;
        const vI = real[vIdx] * wI + imag[vIdx] * wR;
        real[vIdx] = real[uIdx] - vR;
        imag[vIdx] = imag[uIdx] - vI;
        real[uIdx] += vR;
        imag[uIdx] += vI;
        const nextWR = wR * wLenR - wI * wLenI;
        wI = wR * wLenI + wI * wLenR;
        wR = nextWR;
      }
    }
  }
}

function besselI0(x: number): number {
  let sum = 1.0;
  let term = 1.0;
  const halfX = x * 0.5;
  for (let k = 1; k <= 16; k++) {
    const r = halfX / k;
    term *= r * r;
    sum += term;
    if (term < 1e-12 * sum) break;
  }
  return sum;
}

/**
 * Anti-aliased Kaiser-windowed sinc FIR resampler to 16 kHz mono PCM.
 * Applies a bandlimited low-pass cutoff before downsampling (44.1/48 kHz -> 16 kHz)
 * so high-frequency energy never aliases into CTC speech formants.
 */
export function resampleMonoTo16k(pcm: Float32Array, sampleRateHz: number): Float32Array {
  if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    throw new Error('CTC_FRONTEND_INVALID_SAMPLE_RATE');
  }
  if (pcm.length === 0) {
    return pcm;
  }
  if (sampleRateHz === NEMO_SAMPLE_RATE_HZ) {
    let hasInvalid = false;
    for (let i = 0; i < pcm.length; i++) {
      if (!Number.isFinite(pcm[i])) {
        hasInvalid = true;
        break;
      }
    }
    if (!hasInvalid) return pcm;
    const clean = new Float32Array(pcm.length);
    for (let i = 0; i < pcm.length; i++) {
      clean[i] = Number.isFinite(pcm[i]) ? pcm[i] : 0;
    }
    return clean;
  }

  const ratio = NEMO_SAMPLE_RATE_HZ / sampleRateHz;
  const nOut = Math.max(1, Math.round(pcm.length * ratio));
  const out = new Float32Array(nOut);
  const srcStep = sampleRateHz / NEMO_SAMPLE_RATE_HZ;

  // Low-pass cutoff normalized to source sample rate
  const cutoff = ratio < 1 ? 0.45 * ratio : 0.45;
  const halfWidthSrc = ratio < 1 ? Math.min(48, Math.ceil(12 / ratio)) : 12;
  const beta = 5.0;
  const invI0Beta = 1.0 / besselI0(beta);

  for (let i = 0; i < nOut; i++) {
    const center = i * srcStep;
    const startIdx = Math.max(0, Math.floor(center - halfWidthSrc));
    const endIdx = Math.min(pcm.length - 1, Math.ceil(center + halfWidthSrc));
    let acc = 0;
    let weightSum = 0;

    for (let j = startIdx; j <= endIdx; j++) {
      const dist = j - center;
      const normDist = dist / halfWidthSrc;
      if (Math.abs(normDist) > 1) continue;
      const winArg = beta * Math.sqrt(Math.max(0, 1 - normDist * normDist));
      const win = besselI0(winArg) * invI0Beta;
      const x = Math.PI * 2 * cutoff * dist;
      const sinc = Math.abs(x) < 1e-8 ? 2 * cutoff : Math.sin(x) / (Math.PI * dist);
      const w = sinc * win;
      const s = Number.isFinite(pcm[j]) ? pcm[j] : 0;
      acc += s * w;
      weightSum += w;
    }

    out[i] = Math.abs(weightSum) > 1e-12 ? acc / weightSum : 0;
  }

  return out;
}

/**
 * Extracts NeMo-compatible `[1, 80, T]` log-mel spectrogram directly from PCM samples.
 * Matches `benchmarks/phase02/persian_ctc_aligner.py:extract_nemo_log_mel`.
 */
export function extractNemoLogMel80(
  pcmSamples: Float32Array,
  sampleRateHz: number,
  options?: { readonly normalizePerFeature?: boolean },
): NemoLogMelFeatures {
  if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    throw new Error('CTC_FRONTEND_INVALID_SAMPLE_RATE');
  }
  if (pcmSamples.length === 0) {
    throw new Error('CTC_FRONTEND_EMPTY_AUDIO');
  }

  const pcm16k = resampleMonoTo16k(pcmSamples, sampleRateHz);
  const audioDurationSec = pcm16k.length / NEMO_SAMPLE_RATE_HZ;
  const x = pcm16k.length < NEMO_WIN_LENGTH
    ? (() => {
        const padded = new Float32Array(NEMO_WIN_LENGTH);
        padded.set(pcm16k);
        return padded;
      })()
    : pcm16k;

  // Pre-emphasis
  const preemph = new Float32Array(x.length);
  preemph[0] = Number.isFinite(x[0]) ? x[0] : 0;
  for (let i = 1; i < x.length; i++) {
    const cur = Number.isFinite(x[i]) ? x[i] : 0;
    const prev = Number.isFinite(x[i - 1]) ? x[i - 1] : 0;
    preemph[i] = cur - NEMO_PREEMPH * prev;
  }

  // Center zero-padding matching torch.stft(..., center=True)
  const pad = Math.floor(NEMO_N_FFT / 2);
  const yPadLen = preemph.length + 2 * pad;
  const yPad = new Float32Array(yPadLen);
  yPad.set(preemph, pad);

  const nFrames = Math.max(1, 1 + Math.floor((yPadLen - NEMO_N_FFT) / NEMO_HOP_LENGTH));
  const win = getCenteredPeriodicHannWindow();
  const melFb = buildNemoMelFilterbank();
  const nFreqs = 1 + Math.floor(NEMO_N_FFT / 2);

  const out = new Float32Array(NEMO_N_MELS * nFrames);
  const fftReal = new Float64Array(NEMO_N_FFT);
  const fftImag = new Float64Array(NEMO_N_FFT);
  const power = new Float32Array(nFreqs);

  for (let f = 0; f < nFrames; f++) {
    const base = f * NEMO_HOP_LENGTH;
    for (let n = 0; n < NEMO_N_FFT; n++) {
      const sample = base + n < yPadLen ? yPad[base + n] : 0;
      fftReal[n] = sample * win[n];
      fftImag[n] = 0;
    }

    fft512InPlace(fftReal, fftImag);

    for (let k = 0; k < nFreqs; k++) {
      const re = fftReal[k];
      const im = fftImag[k];
      power[k] = re * re + im * im;
    }

    for (let m = 0; m < NEMO_N_MELS; m++) {
      const rowOffset = m * nFreqs;
      let acc = 0;
      for (let k = 0; k < nFreqs; k++) {
        acc += melFb[rowOffset + k] * power[k];
      }
      out[m * nFrames + f] = Math.log(Math.max(0, acc) + NEMO_LOG_GUARD);
    }
  }

  if (options?.normalizePerFeature && nFrames > 1) {
    for (let m = 0; m < NEMO_N_MELS; m++) {
      const rowOffset = m * nFrames;
      let sum = 0;
      for (let f = 0; f < nFrames; f++) sum += out[rowOffset + f];
      const mean = sum / nFrames;
      let sqSum = 0;
      for (let f = 0; f < nFrames; f++) {
        const d = out[rowOffset + f] - mean;
        sqSum += d * d;
      }
      const std = Math.sqrt(sqSum / Math.max(1, nFrames - 1)) + 1e-5;
      for (let f = 0; f < nFrames; f++) {
        out[rowOffset + f] = (out[rowOffset + f] - mean) / std;
      }
    }
  }

  return {
    data: out,
    batch: 1,
    melBins: 80,
    frameCount: nFrames,
    audioDurationSec,
  };
}

/**
 * Parses a standard Sherpa-ONNX / NeMo / Wav2Vec2 `tokens.txt` (`<token> <id>`) vocabulary file
 * and constructs both subword statistics and character-level CTC forced-alignment mappings.
 */
export function parseTokensTxtVocab(
  tokensTxtContent: string,
  options?: { readonly blankIdOverride?: number },
): ParsedTokensVocab {
  const idToToken = new Map<number, string>();
  const tokenToId = new Map<string, number>();
  const charToVocabId = new Map<string, number>();
  let explicitBlankId: number | null = null;
  let padBlankId: number | null = null;
  let unkId = 0;
  let maxId = -1;
  let multiCharTokenCount = 0;

  for (const rawLine of tokensTxtContent.split(/\r?\n/)) {
    if (!rawLine.trim()) continue;
    const lastSpace = rawLine.lastIndexOf(' ');
    if (lastSpace <= 0) continue;
    const tok = rawLine.slice(0, lastSpace);
    const idStr = rawLine.slice(lastSpace + 1).trim();
    const id = Number.parseInt(idStr, 10);
    if (!Number.isInteger(id) || id < 0) continue;

    maxId = Math.max(maxId, id);
    idToToken.set(id, tok);
    tokenToId.set(tok, id);

    if (tok === '<blk>' || tok === '<blank>' || tok === '<eps>') {
      explicitBlankId = id;
    } else if (tok === '<pad>') {
      padBlankId = id;
    } else if (tok === '<unk>') {
      unkId = id;
    }

    if (tok.startsWith('<') && tok.endsWith('>')) continue;

    const bare = tok.startsWith('\u2581') ? tok.slice(1) : tok;
    if (bare.length === 1) {
      if (!tok.startsWith('\u2581') || !charToVocabId.has(bare)) {
        charToVocabId.set(bare, id);
      }
    } else if (bare.length > 1) {
      multiCharTokenCount += 1;
    }
  }

  if (idToToken.size === 0) {
    throw new Error('CTC_VOCAB_EMPTY_OR_INVALID_TOKENS_TXT');
  }

  const aliases: readonly [string, string][] = [
    ['ي', 'ی'],
    ['ى', 'ی'],
    ['ك', 'ک'],
    ['ة', 'ه'],
    ['أ', 'ا'],
    ['إ', 'ا'],
  ];
  for (const [alias, canonical] of aliases) {
    if (!charToVocabId.has(alias) && charToVocabId.has(canonical)) {
      charToVocabId.set(alias, charToVocabId.get(canonical)!);
    }
  }

  const vocabSize = maxId + 1;
  const resolvedBlank =
    typeof options?.blankIdOverride === 'number' &&
    Number.isInteger(options.blankIdOverride) &&
    options.blankIdOverride >= 0 &&
    options.blankIdOverride < vocabSize
      ? options.blankIdOverride
      : (explicitBlankId ?? padBlankId ?? 0);

  const vocabKind: ParsedTokensVocab['vocabKind'] =
    charToVocabId.size > 0 && multiCharTokenCount <= charToVocabId.size * 0.25
      ? 'CHAR_CTC'
      : multiCharTokenCount > 0
        ? 'BPE_SUBWORD_CTC'
        : 'UNKNOWN';

  return {
    vocabSize,
    blankId: resolvedBlank,
    unkId,
    vocabKind,
    multiCharTokenCount,
    idToToken,
    tokenToId,
    charToVocabId,
  };
}

interface ExtractedMeta {
  name?: string;
  shape?: readonly (number | string)[];
  type?: string;
}

function readTensorMeta(
  metadata: unknown,
  tensorName: string,
  indexInNames: number,
): ExtractedMeta | null {
  if (!metadata) return null;
  if (Array.isArray(metadata)) {
    const byName = metadata.find(
      (item) => item && typeof item === 'object' && (item as { name?: string }).name === tensorName,
    );
    const entry = byName ?? metadata[indexInNames];
    if (entry && typeof entry === 'object') {
      const obj = entry as { name?: unknown; shape?: unknown; dimensions?: unknown; type?: unknown };
      const rawShape = Array.isArray(obj.shape)
        ? obj.shape
        : Array.isArray(obj.dimensions)
          ? obj.dimensions
          : undefined;
      return {
        name: typeof obj.name === 'string' ? obj.name : tensorName,
        shape: rawShape as readonly (number | string)[] | undefined,
        type: typeof obj.type === 'string' ? obj.type : undefined,
      };
    }
  } else if (typeof metadata === 'object') {
    const rec = (metadata as Record<string, unknown>)[tensorName];
    if (rec && typeof rec === 'object') {
      const obj = rec as { shape?: unknown; dimensions?: unknown; type?: unknown };
      const rawShape = Array.isArray(obj.shape)
        ? obj.shape
        : Array.isArray(obj.dimensions)
          ? obj.dimensions
          : undefined;
      return {
        name: tensorName,
        shape: rawShape as readonly (number | string)[] | undefined,
        type: typeof obj.type === 'string' ? obj.type : undefined,
      };
    }
  }
  return null;
}

/**
 * Validates ONNX session tensor names, shapes, and vocabulary dimensions BEFORE executing
 * CTC alignment so non-CTC architectures (such as Zipformer RNN-T streaming encoders/joiners
 * or mismatched checkpoints) are rejected cleanly instead of crashing mid-inference.
 */
export function inspectOnnxCtcModelContract(
  session: OnnxSessionLike,
  vocab: ParsedTokensVocab,
): HamtaCtcModelCompatibilityReport {
  const errors: string[] = [];
  const warnings: string[] = [];

  const inNames = [...session.inputNames];
  const outNames = [...session.outputNames];

  if (inNames.length === 0 || outNames.length === 0) {
    errors.push('ONNX model has empty input or output tensor signatures.');
    return {
      compatible: false,
      inputName: null,
      lengthInputName: null,
      outputName: null,
      inputLayout: 'NCHW_MEL_80_T',
      outputVocabDim: null,
      warnings,
      errors,
    };
  }

  const lowerInputs = inNames.map((n) => n.toLowerCase());
  const lowerOutputs = outNames.map((n) => n.toLowerCase());

  // Reject streaming RNN-T / Zipformer encoder-decoder-joiner models immediately
  const hasRnntCachedStates = lowerInputs.some(
    (n) =>
      n.includes('cached_len') ||
      n.includes('cached_avg') ||
      n.includes('decoder_out') ||
      n.includes('encoder_out') ||
      n.includes('joiner'),
  );
  const hasRnntOnlyOutputs =
    (lowerOutputs.includes('encoder_out') ||
      lowerOutputs.includes('decoder_out') ||
      lowerOutputs.includes('joiner_out')) &&
    !lowerOutputs.some((n) => n.includes('logprob') || n.includes('logit'));

  if (hasRnntCachedStates || hasRnntOnlyOutputs || inNames.length > 3) {
    errors.push(
      `Model appears to be an RNN-T/Zipformer encoder/decoder/joiner graph (inputs=[${inNames.join(', ')}], outputs=[${outNames.join(', ')}]), not a standalone CTC posterior model.`,
    );
  }

  const inputName =
    inNames.find((n) => n === 'audio_signal' || n === 'x' || n === 'input_values' || n === 'features') ??
    inNames[0];
  const inputIdx = inNames.indexOf(inputName);
  const lengthInputName =
    inNames.find((n) => n === 'length' || n === 'x_lens' || n === 'audio_signal_length') ?? null;

  const outputName =
    outNames.find((n) => n === 'logprobs' || n === 'logits' || n === 'emission') ?? outNames[0];
  const outputIdx = outNames.indexOf(outputName);

  let inputLayout: OnnxCtcInputLayout = 'NCHW_MEL_80_T';
  const inMeta = readTensorMeta(session.inputMetadata, inputName, inputIdx);
  if (inMeta?.shape) {
    const dims = inMeta.shape;
    if (dims.length === 2 || inputName === 'input_values') {
      inputLayout = 'RAW_WAVEFORM_1D';
    } else if (dims.length === 3) {
      const d1 = typeof dims[1] === 'number' ? dims[1] : null;
      const d2 = typeof dims[2] === 'number' ? dims[2] : null;
      if (d1 === NEMO_N_MELS) {
        inputLayout = 'NCHW_MEL_80_T';
      } else if (d2 === NEMO_N_MELS) {
        inputLayout = 'NTC_MEL_T_80';
      } else if (d1 !== null && d2 === null && d1 !== NEMO_N_MELS) {
        errors.push(`Expected 80 mel bins on input "${inputName}", found static dim=${d1}.`);
      } else if (d2 !== null && d1 === null && d2 !== NEMO_N_MELS) {
        errors.push(`Expected 80 mel bins on input "${inputName}", found static dim=${d2}.`);
      }
    } else if (dims.length > 0 && dims.length !== 2 && dims.length !== 3) {
      errors.push(`Unsupported CTC input tensor rank (${dims.length}D) on "${inputName}".`);
    }
  }

  let outputVocabDim: number | null = null;
  const outMeta = readTensorMeta(session.outputMetadata, outputName, outputIdx);
  if (outMeta?.shape && outMeta.shape.length >= 2) {
    const lastDim = outMeta.shape[outMeta.shape.length - 1];
    if (typeof lastDim === 'number' && Number.isInteger(lastDim) && lastDim > 0) {
      outputVocabDim = lastDim;
      if (lastDim !== vocab.vocabSize) {
        errors.push(
          `CTC output vocab dimension (${lastDim}) does not match tokens.txt vocabSize (${vocab.vocabSize}).`,
        );
      }
    }
  }

  if (vocab.charToVocabId.size === 0) {
    warnings.push('Loaded tokens.txt contains zero single-character entries for character CTC alignment.');
  } else if (vocab.vocabKind === 'BPE_SUBWORD_CTC') {
    warnings.push(
      `Loaded vocabulary has ${vocab.multiCharTokenCount} multi-character BPE tokens alongside ${vocab.charToVocabId.size} single-char entries.`,
    );
  }

  return {
    compatible: errors.length === 0,
    inputName,
    lengthInputName,
    outputName,
    inputLayout,
    outputVocabDim,
    warnings,
    errors,
  };
}

export interface HamtaOnnxCtcProviderOptions {
  readonly modelBytes: Uint8Array;
  readonly tokensText: string;
  readonly modelId?: string;
  readonly modelRevision?: string;
  readonly normalizePerFeature?: boolean;
  readonly subsamplingFactor?: number;
  readonly blankIdOverride?: number;
  readonly wasmPaths?: string;
  readonly executionProviders?: readonly ('wasm' | 'cpu')[];
  /** Optional dependency injection hook for deterministic unit verification */
  readonly sessionOverride?: OnnxSessionLike;
}

function disposeOrtTensorSafely(tensor: unknown): void {
  if (!tensor || typeof tensor !== 'object') return;
  const maybeDisposable = tensor as { dispose?: () => void };
  if (typeof maybeDisposable.dispose === 'function') {
    try {
      maybeDisposable.dispose();
    } catch {
      // Ignore double-dispose
    }
  }
}

export class HamtaOnnxCtcEvidenceProvider {
  public readonly modelId: string;
  public readonly modelRevision: string;
  public readonly vocab: ParsedTokensVocab;
  public readonly compatibility: HamtaCtcModelCompatibilityReport;
  private readonly normalizePerFeature: boolean;
  private readonly subsamplingFactor: number;
  private session: OnnxSessionLike | null = null;
  private disposed = false;

  private constructor(params: {
    session: OnnxSessionLike;
    vocab: ParsedTokensVocab;
    compatibility: HamtaCtcModelCompatibilityReport;
    modelId: string;
    modelRevision: string;
    normalizePerFeature: boolean;
    subsamplingFactor: number;
  }) {
    this.session = params.session;
    this.vocab = params.vocab;
    this.compatibility = params.compatibility;
    this.modelId = params.modelId;
    this.modelRevision = params.modelRevision;
    this.normalizePerFeature = params.normalizePerFeature;
    this.subsamplingFactor = params.subsamplingFactor;
  }

  public static async create(
    options: HamtaOnnxCtcProviderOptions,
  ): Promise<HamtaOnnxCtcEvidenceProvider> {
    const vocab = parseTokensTxtVocab(options.tokensText, {
      blankIdOverride: options.blankIdOverride,
    });
    if (options.wasmPaths && !options.sessionOverride) {
      ort.env.wasm.wasmPaths = options.wasmPaths;
    }
    const providers = options.executionProviders
      ? [...options.executionProviders]
      : ['wasm'];
    const session: OnnxSessionLike = options.sessionOverride
      ? options.sessionOverride
      : await ort.InferenceSession.create(options.modelBytes, {
          executionProviders: providers,
        });

    const compatibility = inspectOnnxCtcModelContract(session, vocab);
    if (!compatibility.compatible) {
      if (typeof session.release === 'function') {
        await session.release().catch(() => {});
      }
      throw new Error(`HAMTA_ONNX_CTC_INCOMPATIBLE_MODEL: ${compatibility.errors.join(' | ')}`);
    }

    return new HamtaOnnxCtcEvidenceProvider({
      session,
      vocab,
      compatibility,
      modelId: options.modelId ?? 'external-ctc-onnx',
      modelRevision: options.modelRevision ?? 'user-loaded',
      normalizePerFeature: options.normalizePerFeature ?? false,
      subsamplingFactor: options.subsamplingFactor ?? NEMO_DEFAULT_SUBSAMPLING,
    });
  }

  /**
   * Executes standalone CTC ONNX forward inference on PCM audio with windowed chunking for
   * long files, cooperative AbortSignal cancellation, and deterministic `tensor.dispose()`.
   */
  public async extractCtcEvidence(params: {
    readonly audioSamples: Float32Array;
    readonly sampleRateHz: number;
    readonly abortSignal?: AbortSignal;
    readonly maxChunkSec?: number;
    readonly overlapSec?: number;
    readonly onProgress?: (info: { readonly completedChunks: number; readonly totalChunks: number }) => void;
  }): Promise<CtcLogProbEvidence> {
    if (this.disposed || !this.session) {
      throw new Error('HAMTA_ONNX_CTC_PROVIDER_DISPOSED');
    }
    if (params.abortSignal?.aborted) {
      throw new Error('HAMTA_ONNX_CTC_CANCELLED');
    }

    const pcm16k = resampleMonoTo16k(params.audioSamples, params.sampleRateHz);
    if (pcm16k.length === 0) {
      throw new Error('CTC_FRONTEND_EMPTY_AUDIO');
    }

    const maxChunkSec = Math.max(4, params.maxChunkSec ?? 20);
    const overlapSec = Math.min(maxChunkSec * 0.25, Math.max(0, params.overlapSec ?? 2));
    const chunkSamples = Math.round(maxChunkSec * NEMO_SAMPLE_RATE_HZ);
    const overlapSamples = Math.round(overlapSec * NEMO_SAMPLE_RATE_HZ);
    const stepSamples = Math.max(NEMO_SAMPLE_RATE_HZ, chunkSamples - overlapSamples);

    const chunks: { startSample: number; endSample: number }[] = [];
    if (pcm16k.length <= chunkSamples) {
      chunks.push({ startSample: 0, endSample: pcm16k.length });
    } else {
      for (let start = 0; start < pcm16k.length; start += stepSamples) {
        const end = Math.min(pcm16k.length, start + chunkSamples);
        chunks.push({ startSample: start, endSample: end });
        if (end >= pcm16k.length) break;
      }
    }

    const signalName = this.compatibility.inputName ?? this.session.inputNames[0];
    const lengthName = this.compatibility.lengthInputName;
    const outName = this.compatibility.outputName ?? this.session.outputNames[0];

    const stitchedFrames: Float32Array[] = [];
    let vocabDimOut = 0;

    for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
      if (params.abortSignal?.aborted || this.disposed || !this.session) {
        throw new Error(
          this.disposed ? 'HAMTA_ONNX_CTC_PROVIDER_DISPOSED' : 'HAMTA_ONNX_CTC_CANCELLED',
        );
      }

      const chunk = chunks[cIdx];
      const chunkPcm = pcm16k.subarray(chunk.startSample, chunk.endSample);
      const mel = extractNemoLogMel80(chunkPcm, NEMO_SAMPLE_RATE_HZ, {
        normalizePerFeature: this.normalizePerFeature,
      });

      const feeds: Record<string, ort.Tensor> = {};
      let outputs: Record<string, ort.Tensor> | null = null;

      try {
        if (this.compatibility.inputLayout === 'RAW_WAVEFORM_1D') {
          feeds[signalName] = new ort.Tensor('float32', chunkPcm, [1, chunkPcm.length]);
          if (lengthName) {
            feeds[lengthName] = new ort.Tensor('int64', BigInt64Array.from([BigInt(chunkPcm.length)]), [1]);
          }
        } else if (this.compatibility.inputLayout === 'NTC_MEL_T_80') {
          const transposed = new Float32Array(mel.frameCount * NEMO_N_MELS);
          for (let m = 0; m < NEMO_N_MELS; m++) {
            const rowOffset = m * mel.frameCount;
            for (let f = 0; f < mel.frameCount; f++) {
              transposed[f * NEMO_N_MELS + m] = mel.data[rowOffset + f];
            }
          }
          feeds[signalName] = new ort.Tensor('float32', transposed, [1, mel.frameCount, NEMO_N_MELS]);
          if (lengthName) {
            feeds[lengthName] = new ort.Tensor('int64', BigInt64Array.from([BigInt(mel.frameCount)]), [1]);
          }
        } else {
          feeds[signalName] = new ort.Tensor('float32', mel.data, [1, NEMO_N_MELS, mel.frameCount]);
          if (lengthName) {
            feeds[lengthName] = new ort.Tensor('int64', BigInt64Array.from([BigInt(mel.frameCount)]), [1]);
          }
        }

        outputs = await this.session.run(feeds);
        if (params.abortSignal?.aborted) {
          throw new Error('HAMTA_ONNX_CTC_CANCELLED');
        }

        const outTensor = outputs[outName];
        if (!outTensor || outTensor.dims.length < 2) {
          throw new Error('HAMTA_ONNX_CTC_INVALID_OUTPUT_TENSOR');
        }

        const dims = outTensor.dims.map(Number);
        const frameCountOut = dims.length === 3 ? dims[1] : dims[0];
        const chunkVocabDim = dims.length === 3 ? dims[2] : dims[1];
        if (frameCountOut <= 0 || chunkVocabDim <= 1) {
          throw new Error('HAMTA_ONNX_CTC_EMPTY_LOGITS');
        }
        if (vocabDimOut === 0) {
          vocabDimOut = chunkVocabDim;
        } else if (vocabDimOut !== chunkVocabDim) {
          throw new Error('HAMTA_ONNX_CTC_CHUNK_VOCAB_MISMATCH');
        }

        const raw = outTensor.data as Float32Array;
        const chunkFrames: Float32Array[] = new Array(frameCountOut);
        for (let t = 0; t < frameCountOut; t++) {
          const frameVec = new Float32Array(chunkVocabDim);
          const offset = t * chunkVocabDim;
          for (let v = 0; v < chunkVocabDim; v++) {
            frameVec[v] = raw[offset + v];
          }
          chunkFrames[t] = frameVec;
        }

        if (chunks.length === 1) {
          stitchedFrames.push(...chunkFrames);
        } else {
          const chunkDurationSec = chunkPcm.length / NEMO_SAMPLE_RATE_HZ;
          const trimFrames =
            chunkDurationSec > 0
              ? Math.floor(((overlapSec * 0.5) / chunkDurationSec) * frameCountOut)
              : 0;
          const startFrame = cIdx === 0 ? 0 : Math.min(frameCountOut - 1, trimFrames);
          const endFrame =
            cIdx === chunks.length - 1
              ? frameCountOut
              : Math.max(startFrame + 1, frameCountOut - trimFrames);
          for (let t = startFrame; t < endFrame; t++) {
            stitchedFrames.push(chunkFrames[t]);
          }
        }

        params.onProgress?.({ completedChunks: cIdx + 1, totalChunks: chunks.length });
      } finally {
        for (const t of Object.values(feeds)) {
          disposeOrtTensorSafely(t);
        }
        if (outputs) {
          for (const t of Object.values(outputs)) {
            disposeOrtTensorSafely(t);
          }
        }
      }
    }

    const totalAudioDurationSec = pcm16k.length / NEMO_SAMPLE_RATE_HZ;
    const defaultStride = (NEMO_HOP_LENGTH * this.subsamplingFactor) / NEMO_SAMPLE_RATE_HZ;
    const frameStrideSec =
      totalAudioDurationSec > 0 && stitchedFrames.length > 0
        ? totalAudioDurationSec / stitchedFrames.length
        : defaultStride;

    return {
      logProbsPerFrame: stitchedFrames,
      frameStrideSec,
      blankId: this.vocab.blankId < vocabDimOut ? this.vocab.blankId : 0,
      charToVocabId: this.vocab.charToVocabId,
      modelId: this.modelId,
      modelRevision: this.modelRevision,
    };
  }

  public async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    const s = this.session;
    this.session = null;
    if (s && typeof s.release === 'function') {
      await s.release();
    }
  }
}

/**
 * Parses and strictly validates an external JSON `CtcLogProbEvidence` artifact
 * (for example exported from an offline Python CTC posterior extractor or Companion service).
 */
export function parseExternalCtcEvidenceJson(rawJsonText: string): CtcLogProbEvidence {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    throw new Error('INVALID_CTC_EVIDENCE_JSON');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('INVALID_CTC_EVIDENCE_OBJECT');
  }
  const obj = parsed as Record<string, unknown>;
  const frameStrideSec = Number(obj.frameStrideSec);
  const blankId = Number(obj.blankId);
  if (!Number.isFinite(frameStrideSec) || frameStrideSec <= 0) {
    throw new Error('INVALID_CTC_EVIDENCE_FRAME_STRIDE');
  }
  if (!Number.isInteger(blankId) || blankId < 0) {
    throw new Error('INVALID_CTC_EVIDENCE_BLANK_ID');
  }

  const rawFrames = obj.logProbsPerFrame;
  if (!Array.isArray(rawFrames) || rawFrames.length === 0) {
    throw new Error('INVALID_CTC_EVIDENCE_EMPTY_FRAMES');
  }
  const firstFrame = rawFrames[0];
  if (!Array.isArray(firstFrame) || firstFrame.length < 2) {
    throw new Error('INVALID_CTC_EVIDENCE_VOCAB_DIM');
  }
  const vocabDim = firstFrame.length;
  if (blankId >= vocabDim) {
    throw new Error('INVALID_CTC_EVIDENCE_BLANK_OUT_OF_RANGE');
  }

  const logProbsPerFrame: Float32Array[] = rawFrames.map((row, idx) => {
    if (!Array.isArray(row) || row.length !== vocabDim) {
      throw new Error(`INVALID_CTC_EVIDENCE_FRAME_SHAPE:${idx}`);
    }
    const vec = new Float32Array(vocabDim);
    for (let v = 0; v < vocabDim; v++) {
      const rawCell = row[v];
      if (typeof rawCell !== 'number' || (!Number.isFinite(rawCell) && rawCell !== -Infinity)) {
        throw new Error(`INVALID_CTC_EVIDENCE_NAN_OR_POSINF:${idx}:${v}`);
      }
      vec[v] = rawCell;
    }
    return vec;
  });

  const charToVocabId = new Map<string, number>();
  const rawVocab = obj.charToVocabId;
  if (rawVocab && typeof rawVocab === 'object' && !Array.isArray(rawVocab)) {
    for (const [ch, idVal] of Object.entries(rawVocab as Record<string, unknown>)) {
      const vid = Number(idVal);
      if (ch.length >= 1 && Number.isInteger(vid) && vid >= 0 && vid < vocabDim) {
        charToVocabId.set(ch, vid);
      }
    }
  } else if (typeof obj.tokensText === 'string') {
    const parsedTokens = parseTokensTxtVocab(obj.tokensText);
    for (const [ch, vid] of parsedTokens.charToVocabId.entries()) {
      if (vid < vocabDim) charToVocabId.set(ch, vid);
    }
  }
  if (charToVocabId.size === 0) {
    throw new Error('INVALID_CTC_EVIDENCE_EMPTY_CHAR_VOCAB');
  }

  return {
    logProbsPerFrame,
    frameStrideSec,
    blankId,
    charToVocabId,
    modelId: typeof obj.modelId === 'string' && obj.modelId.trim() ? obj.modelId.trim() : 'external-ctc-json',
    modelRevision:
      typeof obj.modelRevision === 'string' && obj.modelRevision.trim()
        ? obj.modelRevision.trim()
        : '1.0.0',
  };
}
