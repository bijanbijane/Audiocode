/**
 * HAMTA — Optional CTC Acoustic Evidence Provider (Browser ONNX Runtime Web + External JSON)
 *
 * Strictly decoupled from SHAHAB ASR: loads user-supplied or separately acquired CTC ONNX
 * checkpoints (Wav2Vec2-CTC / Conformer-CTC / NeMo FastConformer-CTC) or precomputed CTC
 * frame log-probabilities (.ctc.json) to supply real acoustic evidence to `HamtaAlignmentEngine`.
 */

import * as ort from 'onnxruntime-web';
import type { CtcLogProbEvidence } from './HamtaAlignmentEngine';

export interface ParsedCtcVocab {
  readonly vocabSize: number;
  readonly blankId: number;
  readonly charToVocabId: Map<string, number>;
  readonly idToToken: readonly string[];
}

export interface OrtTensorLike {
  readonly type?: string;
  readonly dims: readonly number[];
  readonly data: Float32Array | Int32Array | BigInt64Array | Uint8Array | ArrayLike<number>;
  dispose?: () => void;
}

export interface DecodedMonoPcmAudio {
  readonly samples: Float32Array;
  readonly sampleRateHz: number;
  readonly channelsSource: number;
  readonly bitDepth: number;
  readonly formatLabel: string;
}

export interface OrtTensorMetadataLike {
  readonly name?: string;
  readonly dimensions?: readonly (number | string)[];
  readonly type?: string;
}

export interface OrtInferenceSessionLike {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  readonly inputMetadata?: readonly OrtTensorMetadataLike[] | Record<string, OrtTensorMetadataLike>;
  readonly outputMetadata?: readonly OrtTensorMetadataLike[] | Record<string, OrtTensorMetadataLike>;
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensorLike>>;
  release?: () => Promise<void>;
}

export type OnnxSessionVerificationState =
  | 'USER_LOADED_ONNX_SESSION'
  | 'UNVERIFIED_INJECTED_SESSION';

export interface HamtaOnnxCtcProviderCreateOptions {
  readonly modelBytes?: Uint8Array;
  readonly modelFile?: Blob;
  readonly externalDataFile?: { readonly path: string; readonly file: Blob };
  readonly tokensText: string;
  readonly modelId: string;
  readonly modelRevision: string;
  readonly wasmPaths?: string;
  readonly numThreads?: number;
  readonly chunkDurationSec?: number;
  readonly chunkOverlapSec?: number;
  readonly blankTokenId?: number;
  /** Optional dependency injection hook for deterministic Node/Vitest tests */
  readonly sessionFactory?: (
    modelBytes: Uint8Array,
    options: { readonly wasmPaths: string; readonly numThreads: number },
  ) => Promise<OrtInferenceSessionLike>;
}

export interface OnnxCtcContractSummary {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  readonly inputLayout: 'MEL_80_T' | 'MEL_T_80' | 'RAW_WAVE';
  readonly expectedSampleRateHz: number;
  readonly vocabSize: number;
  readonly blankId: number;
  readonly modelSizeBytes: number;
  readonly memoryOptimizationMode: string;
}

export interface ExtractCtcEvidenceParams {
  readonly audioSamples: Float32Array;
  readonly sampleRateHz: number;
  readonly abortSignal?: AbortSignal;
  readonly onProgress?: (progress: {
    readonly completedChunks: number;
    readonly totalChunks: number;
  }) => void;
}

const TARGET_SAMPLE_RATE = 16_000;
const BLANK_TOKEN_NAMES = new Set([
  '<blk>',
  '<eps>',
  '<blank>',
  '<pad>',
  '[PAD]',
  '[BLANK]',
  '▁<blk>',
  '',
]);

/**
 * Parses either `tokens.txt` (`<token> <id>` or one token per line) or JSON vocabulary map.
 */
export function parseCtcTokensText(
  tokensText: string,
  explicitBlankId?: number,
): ParsedCtcVocab {
  const trimmed = tokensText.trim();
  if (!trimmed) {
    throw new Error('HAMTA_CTC_VOCAB_EMPTY: tokens.txt is empty.');
  }

  const charToVocabId = new Map<string, number>();
  const idToTokenArr: string[] = [];
  let detectedBlankId: number | null =
    typeof explicitBlankId === 'number' && Number.isInteger(explicitBlankId) && explicitBlankId >= 0
      ? explicitBlankId
      : null;

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) {
      parsed.forEach((tok, idx) => {
        const s = String(tok);
        idToTokenArr[idx] = s;
        if (BLANK_TOKEN_NAMES.has(s) && detectedBlankId === null) {
          detectedBlankId = idx;
        } else {
          const clean = s.replace(/^\u2581/, '');
          if (clean.length > 0) charToVocabId.set(clean, idx);
        }
      });
    } else if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        const id = typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : NaN;
        if (Number.isNaN(id)) continue;
        idToTokenArr[id] = k;
        if (BLANK_TOKEN_NAMES.has(k) && detectedBlankId === null) {
          detectedBlankId = id;
        } else {
          const clean = k.replace(/^\u2581/, '');
          if (clean.length > 0) charToVocabId.set(clean, id);
        }
      }
    }
  } else {
    const lines = trimmed.split(/\r?\n/);
    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const line = lines[lineIdx];
      if (!line.trim()) continue;
      // Match `<token> <id>` (token can itself be a single space when format is `  12`)
      const match = /^(.*)\s+(\d+)\s*$/.exec(line);
      let tok: string;
      let id: number;
      if (match) {
        tok = match[1];
        id = Number.parseInt(match[2], 10);
      } else {
        tok = line.trim();
        id = lineIdx;
      }
      idToTokenArr[id] = tok;
      if (BLANK_TOKEN_NAMES.has(tok.trim()) && detectedBlankId === null) {
        detectedBlankId = id;
      } else {
        const clean = tok === ' ' ? ' ' : tok.replace(/^\u2581/, '').trim() || tok;
        if (clean.length > 0 && !charToVocabId.has(clean)) {
          charToVocabId.set(clean, id);
        }
      }
    }
  }

  for (let i = 0; i < idToTokenArr.length; i++) {
    if (idToTokenArr[i] === undefined) idToTokenArr[i] = `<unk_${i}>`;
  }

  const vocabSize = idToTokenArr.length;
  if (vocabSize === 0) {
    throw new Error('HAMTA_CTC_VOCAB_INVALID: No tokens parsed from vocabulary.');
  }

  return {
    vocabSize,
    blankId: detectedBlankId ?? 0,
    charToVocabId,
    idToToken: idToTokenArr,
  };
}

function readAsciiTag(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

/**
 * Pure TypeScript RIFF/WAVE PCM decoder (supports 8/16/24/32-bit PCM & 32/64-bit IEEE float,
 * downmixing multi-channel recordings cleanly to mono Float32 PCM).
 */
export function decodeAudioBufferToMonoPcm(rawBytes: Uint8Array): DecodedMonoPcmAudio {
  if (!(rawBytes instanceof Uint8Array) || rawBytes.byteLength < 44) {
    throw new Error('HAMTA_WAV_INVALID_HEADER: Buffer shorter than 44-byte RIFF/WAVE header.');
  }
  const view = new DataView(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
  if (readAsciiTag(view, 0) !== 'RIFF' || readAsciiTag(view, 8) !== 'WAVE') {
    throw new Error('HAMTA_WAV_INVALID_HEADER: Not a valid RIFF/WAVE container.');
  }

  let audioFormat = 0;
  let numChannels = 0;
  let sampleRateHz = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  let cursor = 12;
  while (cursor + 8 <= rawBytes.byteLength) {
    const chunkId = readAsciiTag(view, cursor);
    const chunkSize = view.getUint32(cursor + 4, true);
    const payloadStart = cursor + 8;
    const payloadEnd = payloadStart + chunkSize;
    if (chunkSize > rawBytes.byteLength - payloadStart) {
      if (chunkId === 'data') {
        // Handle truncated trailing WAV chunk bounds defensively
        dataOffset = payloadStart;
        dataSize = Math.max(0, rawBytes.byteLength - payloadStart);
        break;
      }
      throw new Error(`HAMTA_WAV_CORRUPT_DATA: Chunk "${chunkId}" exceeds buffer length.`);
    }

    if (chunkId === 'fmt ') {
      if (chunkSize < 16) {
        throw new Error('HAMTA_WAV_INVALID_HEADER: fmt chunk too small.');
      }
      audioFormat = view.getUint16(payloadStart, true);
      numChannels = view.getUint16(payloadStart + 2, true);
      sampleRateHz = view.getUint32(payloadStart + 4, true);
      bitsPerSample = view.getUint16(payloadStart + 14, true);
      if (audioFormat === 0xfffe && chunkSize >= 40) {
        // WAVE_FORMAT_EXTENSIBLE: check SubFormat first 2 bytes (1=PCM, 3=IEEE float)
        audioFormat = view.getUint16(payloadStart + 24, true);
      }
    } else if (chunkId === 'data') {
      dataOffset = payloadStart;
      dataSize = chunkSize;
      break;
    }

    cursor = payloadEnd + (chunkSize % 2);
  }

  if (dataOffset < 0 || numChannels < 1 || sampleRateHz < 1000) {
    throw new Error('HAMTA_WAV_INVALID_HEADER: Missing fmt/data chunk or invalid channel/rate.');
  }

  const bytesPerSample = Math.floor(bitsPerSample / 8);
  if (
    (audioFormat !== 1 && audioFormat !== 3) ||
    bytesPerSample <= 0 ||
    (audioFormat === 1 && ![1, 2, 3, 4].includes(bytesPerSample)) ||
    (audioFormat === 3 && ![4, 8].includes(bytesPerSample))
  ) {
    throw new Error(
      `HAMTA_WAV_UNSUPPORTED_FORMAT: format=${audioFormat}, bitsPerSample=${bitsPerSample}.`,
    );
  }

  const frameStrideBytes = bytesPerSample * numChannels;
  const totalFrames = Math.floor(dataSize / frameStrideBytes);
  if (totalFrames === 0) {
    throw new Error('HAMTA_WAV_CORRUPT_DATA: Audio data chunk has zero samples.');
  }

  const mono = new Float32Array(totalFrames);
  for (let f = 0; f < totalFrames; f++) {
    let chSum = 0;
    const frameBase = dataOffset + f * frameStrideBytes;
    for (let ch = 0; ch < numChannels; ch++) {
      const p = frameBase + ch * bytesPerSample;
      let val = 0;
      if (audioFormat === 3) {
        val = bytesPerSample === 4 ? view.getFloat32(p, true) : view.getFloat64(p, true);
      } else if (bytesPerSample === 1) {
        val = (view.getUint8(p) - 128) / 128;
      } else if (bytesPerSample === 2) {
        val = view.getInt16(p, true) / 32768;
      } else if (bytesPerSample === 3) {
        const b0 = view.getUint8(p);
        const b1 = view.getUint8(p + 1);
        const b2 = view.getUint8(p + 2);
        let raw = b0 | (b1 << 8) | (b2 << 16);
        if (raw & 0x800000) raw |= ~0xffffff;
        val = raw / 8388608;
      } else if (bytesPerSample === 4) {
        val = view.getInt32(p, true) / 2147483648;
      }
      chSum += Number.isFinite(val) ? val : 0;
    }
    mono[f] = Math.max(-1, Math.min(1, chSum / numChannels));
  }

  return {
    samples: mono,
    sampleRateHz,
    channelsSource: numChannels,
    bitDepth: bitsPerSample,
    formatLabel: audioFormat === 3 ? `WAVE_IEEE_FLOAT_${bitsPerSample}` : `WAVE_PCM_${bitsPerSample}`,
  };
}

/**
 * Decodes WAV bytes synchronously or delegates encoded audio containers (MP3/M4A/OGG/WebM)
 * to WebAudio `AudioContext.decodeAudioData` when available in Browser.
 */
export async function decodeAudioInputToMonoPcm(
  input: Uint8Array | ArrayBuffer | Blob,
): Promise<DecodedMonoPcmAudio> {
  const bytes =
    input instanceof Uint8Array
      ? input
      : input instanceof ArrayBuffer
        ? new Uint8Array(input)
        : new Uint8Array(await input.arrayBuffer());

  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45
  ) {
    return decodeAudioBufferToMonoPcm(bytes);
  }

  const globalWithAudio = globalThis as unknown as {
    AudioContext?: new () => {
      decodeAudioData(buf: ArrayBuffer): Promise<{
        sampleRate: number;
        numberOfChannels: number;
        length: number;
        getChannelData(c: number): Float32Array;
      }>;
      close?: () => Promise<void>;
    };
    webkitAudioContext?: new () => {
      decodeAudioData(buf: ArrayBuffer): Promise<{
        sampleRate: number;
        numberOfChannels: number;
        length: number;
        getChannelData(c: number): Float32Array;
      }>;
      close?: () => Promise<void>;
    };
  };
  const Ctor = globalWithAudio.AudioContext ?? globalWithAudio.webkitAudioContext;
  if (!Ctor) {
    throw new Error(
      'HAMTA_AUDIO_DECODE_UNSUPPORTED: Only uncompressed RIFF/WAVE is supported without Browser AudioContext.',
    );
  }
  const ctx = new Ctor();
  try {
    const copy = bytes.slice().buffer;
    const decoded = await ctx.decodeAudioData(copy);
    const chCount = Math.max(1, decoded.numberOfChannels);
    const mono = new Float32Array(decoded.length);
    for (let ch = 0; ch < chCount; ch++) {
      const chData = decoded.getChannelData(ch);
      for (let i = 0; i < decoded.length; i++) {
        mono[i] += chData[i] / chCount;
      }
    }
    return {
      samples: mono,
      sampleRateHz: decoded.sampleRate,
      channelsSource: chCount,
      bitDepth: 32,
      formatLabel: 'WEBAUDIO_DECODED_F32',
    };
  } finally {
    await ctx.close?.().catch(() => {});
  }
}

function lanczosKernel(x: number, a = 3): number {
  if (Math.abs(x) < 1e-8) return 1;
  if (Math.abs(x) >= a) return 0;
  const pix = Math.PI * x;
  return (a * Math.sin(pix) * Math.sin(pix / a)) / (pix * pix);
}

/**
 * Anti-aliased windowed-sinc (Lanczos-3) resampler to 16 kHz mono Float32 PCM.
 * Downsampling scales the sinc cutoff bandwidth cleanly by `16000 / sampleRateHz`.
 */
export function resampleTo16kMono(
  samples: Float32Array,
  sampleRateHz: number,
): Float32Array {
  if (!(samples instanceof Float32Array) || samples.length === 0) {
    throw new Error('HAMTA_CTC_INVALID_AUDIO: Audio buffer is empty.');
  }
  if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    throw new Error(`HAMTA_CTC_INVALID_SAMPLE_RATE: ${String(sampleRateHz)}`);
  }
  if (Math.round(sampleRateHz) === TARGET_SAMPLE_RATE) {
    const out = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      out[i] = Number.isFinite(samples[i]) ? samples[i] : 0;
    }
    return out;
  }

  const ratio = sampleRateHz / TARGET_SAMPLE_RATE;
  const outLen = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLen);
  const a = 3;
  const filterScale = ratio > 1 ? 1 / ratio : 1;
  const support = Math.ceil(a / filterScale);

  for (let i = 0; i < outLen; i++) {
    const srcPos = i * ratio;
    const center = Math.floor(srcPos);
    const startIdx = Math.max(0, center - support);
    const endIdx = Math.min(samples.length - 1, center + support);
    let weightedSum = 0;
    let normSum = 0;
    for (let j = startIdx; j <= endIdx; j++) {
      const dist = (srcPos - j) * filterScale;
      const w = lanczosKernel(dist, a);
      const s = Number.isFinite(samples[j]) ? samples[j] : 0;
      weightedSum += s * w;
      normSum += w;
    }
    out[i] = normSum > 1e-8 ? weightedSum / normSum : 0;
  }
  return out;
}

// Fast in-place radix-2 Cooley-Tukey FFT for N power of two
function fftPowerSpectrum(re: Float32Array, im: Float32Array, powerOut: Float32Array): void {
  const n = re.length;
  // Bit-reversal permutation
  let j = 0;
  for (let i = 0; i < n; i++) {
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
    let m = n >> 1;
    while (m >= 1 && j >= m) {
      j -= m;
      m >>= 1;
    }
    j += m;
  }

  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = (-2 * Math.PI) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const angle = step * k;
        const wr = Math.cos(angle);
        const wi = Math.sin(angle);
        const idx1 = start + k;
        const idx2 = idx1 + half;
        const tre = wr * re[idx2] - wi * im[idx2];
        const tim = wr * im[idx2] + wi * re[idx2];
        re[idx2] = re[idx1] - tre;
        im[idx2] = im[idx1] - tim;
        re[idx1] += tre;
        im[idx1] += tim;
      }
    }
  }

  const bins = powerOut.length;
  for (let k = 0; k < bins; k++) {
    powerOut[k] = re[k] * re[k] + im[k] * im[k];
  }
}

function hzToMel(hz: number): number {
  return 2595 * Math.log10(1 + hz / 700);
}

function melToHz(mel: number): number {
  return 700 * (Math.pow(10, mel / 2595) - 1);
}

/**
 * Computes NeMo/Whisper-compatible 80-bin Log-Mel features (`[numFrames, 80]`)
 * with 25ms Hann window (400 samples), 10ms hop (160 samples), 512 FFT, 0.97 pre-emphasis.
 */
export function computeLogMelSpectrogram80(samples16k: Float32Array): {
  readonly features: Float32Array;
  readonly numFrames: number;
  readonly numMelBins: number;
} {
  const fftSize = 512;
  const winLen = 400; // 25ms @ 16kHz
  const hopLen = 160; // 10ms @ 16kHz
  const numMelBins = 80;
  const specBins = fftSize / 2 + 1;

  const numFrames = Math.max(1, Math.floor((Math.max(samples16k.length, winLen) - winLen) / hopLen) + 1);
  const hann = new Float32Array(winLen);
  for (let i = 0; i < winLen; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (winLen - 1)));
  }

  // Build triangular Mel filterbank (0 Hz -> 8000 Hz)
  const melLow = hzToMel(0);
  const melHigh = hzToMel(TARGET_SAMPLE_RATE / 2);
  const melPoints = new Float32Array(numMelBins + 2);
  for (let m = 0; m < melPoints.length; m++) {
    melPoints[m] = melLow + ((melHigh - melLow) * m) / (numMelBins + 1);
  }
  const binFreqs = new Float32Array(numMelBins + 2);
  for (let m = 0; m < melPoints.length; m++) {
    binFreqs[m] = Math.floor(((fftSize + 1) * melToHz(melPoints[m])) / TARGET_SAMPLE_RATE);
  }

  const features = new Float32Array(numFrames * numMelBins);
  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);
  const power = new Float32Array(specBins);

  for (let f = 0; f < numFrames; f++) {
    const start = f * hopLen;
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < winLen; i++) {
      const idx = start + i;
      const cur = idx < samples16k.length ? samples16k[idx] : 0;
      const prev = idx > 0 && idx - 1 < samples16k.length ? samples16k[idx - 1] : 0;
      re[i] = (cur - 0.97 * prev) * hann[i];
    }
    fftPowerSpectrum(re, im, power);

    const outOffset = f * numMelBins;
    for (let m = 0; m < numMelBins; m++) {
      const left = binFreqs[m];
      const center = binFreqs[m + 1];
      const right = binFreqs[m + 2];
      let melSum = 0;
      for (let k = Math.max(0, left); k <= Math.min(specBins - 1, right); k++) {
        let weight = 0;
        if (k >= left && k <= center && center > left) {
          weight = (k - left) / (center - left);
        } else if (k > center && k <= right && right > center) {
          weight = (right - k) / (right - center);
        }
        melSum += power[k] * weight;
      }
      features[outOffset + m] = Math.log(Math.max(1e-10, melSum));
    }
  }

  // Per-feature CMVN normalization across frames when >= 2 frames
  if (numFrames >= 2) {
    for (let m = 0; m < numMelBins; m++) {
      let sum = 0;
      for (let f = 0; f < numFrames; f++) sum += features[f * numMelBins + m];
      const mean = sum / numFrames;
      let varSum = 0;
      for (let f = 0; f < numFrames; f++) {
        const d = features[f * numMelBins + m] - mean;
        varSum += d * d;
      }
      const std = Math.sqrt(varSum / numFrames) + 1e-5;
      for (let f = 0; f < numFrames; f++) {
        features[f * numMelBins + m] = (features[f * numMelBins + m] - mean) / std;
      }
    }
  }

  return { features, numFrames, numMelBins };
}

function normalizeLogitsRowToLogProbs(row: ArrayLike<number>, start: number, vocabSize: number): Float32Array {
  const out = new Float32Array(vocabSize);
  let maxVal = -Infinity;
  let hasPositive = false;
  for (let v = 0; v < vocabSize; v++) {
    const val = Number(row[start + v]);
    if (Number.isFinite(val)) {
      if (val > maxVal) maxVal = val;
      if (val > 0.001) hasPositive = true;
    }
  }
  if (!Number.isFinite(maxVal)) {
    out.fill(-30);
    return out;
  }
  if (!hasPositive && maxVal <= 0.001) {
    for (let v = 0; v < vocabSize; v++) {
      const val = Number(row[start + v]);
      out[v] = Number.isFinite(val) ? Math.max(-30, Math.min(0, val)) : -30;
    }
    return out;
  }

  let expSum = 0;
  for (let v = 0; v < vocabSize; v++) {
    const val = Number(row[start + v]);
    expSum += Number.isFinite(val) ? Math.exp(val - maxVal) : 0;
  }
  const logNorm = maxVal + Math.log(Math.max(1e-12, expSum));
  for (let v = 0; v < vocabSize; v++) {
    const val = Number(row[start + v]);
    out[v] = Number.isFinite(val) ? Math.max(-30, val - logNorm) : -30;
  }
  return out;
}

function resolveSessionInputLayout(session: OrtInferenceSessionLike | null): 'MEL_80_T' | 'MEL_T_80' | 'RAW_WAVE' {
  const inputNames = session?.inputNames ?? [];
  const primaryInput = inputNames[0] ?? 'input_values';
  const meta = session?.inputMetadata;
  let dims: readonly (number | string)[] | undefined;
  if (Array.isArray(meta) && meta[0]?.dimensions) {
    dims = meta[0].dimensions;
  } else if (meta && !Array.isArray(meta)) {
    const metaRecord = meta as Record<string, OrtTensorMetadataLike>;
    if (metaRecord[primaryInput]?.dimensions) {
      dims = metaRecord[primaryInput].dimensions;
    }
  }

  if (dims && dims.length === 3) {
    if (dims[2] === 80 && dims[1] !== 80) return 'MEL_T_80';
    return 'MEL_80_T';
  }
  if (dims && dims.length === 2) {
    return 'RAW_WAVE';
  }

  if (
    primaryInput.includes('audio_signal') ||
    primaryInput.includes('mel') ||
    primaryInput.includes('feat')
  ) {
    return 'MEL_80_T';
  }
  return 'RAW_WAVE';
}

function validateStaticOutputVocabIfKnown(
  session: OrtInferenceSessionLike,
  vocabSize: number,
): void {
  const outName = session.outputNames?.[0];
  const meta = session.outputMetadata;
  let dims: readonly (number | string)[] | undefined;
  if (Array.isArray(meta) && meta[0]?.dimensions) {
    dims = meta[0].dimensions;
  } else if (meta && !Array.isArray(meta) && outName) {
    const rec = meta as Record<string, OrtTensorMetadataLike>;
    dims = rec[outName]?.dimensions;
  }
  if (!dims || dims.length < 2) return;
  const numericDims = dims.filter((d): d is number => typeof d === 'number' && Number.isFinite(d) && d > 1);
  if (numericDims.length === 0) return;
  const lastDim = dims[dims.length - 1];
  const prevDim = dims.length >= 2 ? dims[dims.length - 2] : undefined;
  const hasKnownMatch = lastDim === vocabSize || prevDim === vocabSize;
  const bothStaticNumeric =
    typeof lastDim === 'number' &&
    lastDim > 1 &&
    (dims.length < 3 || (typeof prevDim === 'number' && prevDim > 1));
  if (bothStaticNumeric && !hasKnownMatch) {
    throw new Error(
      `HAMTA_CTC_VOCAB_DIMENSION_MISMATCH: model static output dims [${dims.join(',')}] do not match tokens.txt vocabSize=${vocabSize}.`,
    );
  }
}

export class HamtaOnnxCtcEvidenceProvider {
  public readonly modelId: string;
  public readonly modelRevision: string;
  public readonly vocab: ParsedCtcVocab;
  public readonly verificationState: OnnxSessionVerificationState;
  public readonly contractSummary: OnnxCtcContractSummary;
  private readonly chunkDurationSec: number;
  private readonly chunkOverlapSec: number;
  private session: OrtInferenceSessionLike | null;
  private disposed = false;

  private constructor(params: {
    readonly modelId: string;
    readonly modelRevision: string;
    readonly vocab: ParsedCtcVocab;
    readonly verificationState: OnnxSessionVerificationState;
    readonly contractSummary: OnnxCtcContractSummary;
    readonly chunkDurationSec: number;
    readonly chunkOverlapSec: number;
    readonly session: OrtInferenceSessionLike;
  }) {
    this.modelId = params.modelId;
    this.modelRevision = params.modelRevision;
    this.vocab = params.vocab;
    this.verificationState = params.verificationState;
    this.contractSummary = params.contractSummary;
    this.chunkDurationSec = params.chunkDurationSec;
    this.chunkOverlapSec = params.chunkOverlapSec;
    this.session = params.session;
  }

  public static async create(
    options: HamtaOnnxCtcProviderCreateOptions,
  ): Promise<HamtaOnnxCtcEvidenceProvider> {
    const modelSizeBytes = options.modelBytes?.byteLength ?? options.modelFile?.size ?? 0;
    if (modelSizeBytes === 0) {
      throw new Error('HAMTA_CTC_MODEL_BYTES_EMPTY: Valid .onnx model bytes or File required.');
    }
    const vocab = parseCtcTokensText(options.tokensText, options.blankTokenId);
    const wasmPaths = options.wasmPaths ?? '/ort/';
    const numThreads =
      typeof options.numThreads === 'number' && options.numThreads > 0
        ? Math.round(options.numThreads)
        : 1;

    let session: OrtInferenceSessionLike;
    let verificationState: OnnxSessionVerificationState;
    let memoryOptimizationMode = 'BUFFER_DIRECT';

    if (options.sessionFactory) {
      const resolvedBytes =
        options.modelBytes ?? new Uint8Array(await options.modelFile!.arrayBuffer());
      session = await options.sessionFactory(resolvedBytes, { wasmPaths, numThreads });
      verificationState = 'UNVERIFIED_INJECTED_SESSION';
      memoryOptimizationMode = options.modelFile ? 'STREAMED_FILE_SESSION' : 'INJECTED_BUFFER';
    } else {
      ort.env.wasm.wasmPaths = wasmPaths;
      ort.env.wasm.numThreads = numThreads;
      const canUseBlobUrl =
        Boolean(options.modelFile) &&
        typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function' &&
        typeof URL.revokeObjectURL === 'function';

      let modelBlobUrl: string | null = null;
      let extDataBlobUrl: string | null = null;
      try {
        const sessionOptions: Record<string, unknown> = {
          executionProviders: ['wasm'],
          graphOptimizationLevel: 'all',
          enableCpuMemArena: true,
          enableMemPattern: true,
        };
        if (options.externalDataFile) {
          if (canUseBlobUrl) {
            extDataBlobUrl = URL.createObjectURL(options.externalDataFile.file);
            sessionOptions.externalData = [
              { path: options.externalDataFile.path, data: extDataBlobUrl },
            ];
          } else {
            sessionOptions.externalData = [
              {
                path: options.externalDataFile.path,
                data: new Uint8Array(await options.externalDataFile.file.arrayBuffer()),
              },
            ];
          }
        }

        if (canUseBlobUrl && options.modelFile) {
          modelBlobUrl = URL.createObjectURL(options.modelFile);
          memoryOptimizationMode = 'BLOB_URL_ZERO_JS_DUPLICATE';
          const created = await ort.InferenceSession.create(
            modelBlobUrl,
            sessionOptions as ort.InferenceSession.SessionOptions,
          );
          session = created as unknown as OrtInferenceSessionLike;
        } else {
          const bytes =
            options.modelBytes ?? new Uint8Array(await options.modelFile!.arrayBuffer());
          memoryOptimizationMode = 'EPHEMERAL_UINT8_ARRAY';
          const created = await ort.InferenceSession.create(
            bytes,
            sessionOptions as ort.InferenceSession.SessionOptions,
          );
          session = created as unknown as OrtInferenceSessionLike;
        }
        verificationState = 'USER_LOADED_ONNX_SESSION';
      } finally {
        if (modelBlobUrl) URL.revokeObjectURL(modelBlobUrl);
        if (extDataBlobUrl) URL.revokeObjectURL(extDataBlobUrl);
      }
    }

    validateStaticOutputVocabIfKnown(session, vocab.vocabSize);

    const chunkDurationSec =
      typeof options.chunkDurationSec === 'number' && options.chunkDurationSec > 1
        ? options.chunkDurationSec
        : 20;
    const chunkOverlapSec =
      typeof options.chunkOverlapSec === 'number' && options.chunkOverlapSec > 0
        ? Math.min(chunkDurationSec * 0.25, options.chunkOverlapSec)
        : 0;
    const inputLayout = resolveSessionInputLayout(session);

    return new HamtaOnnxCtcEvidenceProvider({
      modelId: options.modelId,
      modelRevision: options.modelRevision,
      vocab,
      verificationState,
      contractSummary: {
        inputNames: session.inputNames ?? [],
        outputNames: session.outputNames ?? [],
        inputLayout,
        expectedSampleRateHz: TARGET_SAMPLE_RATE,
        vocabSize: vocab.vocabSize,
        blankId: vocab.blankId,
        modelSizeBytes,
        memoryOptimizationMode,
      },
      chunkDurationSec,
      chunkOverlapSec,
      session,
    });
  }

  private resolvePrimaryInputLayout(): 'MEL_80_T' | 'MEL_T_80' | 'RAW_WAVE' {
    return resolveSessionInputLayout(this.session);
  }

  public async extractCtcEvidence(
    params: ExtractCtcEvidenceParams,
  ): Promise<CtcLogProbEvidence> {
    if (this.disposed || !this.session) {
      throw new Error('HAMTA_CTC_PROVIDER_DISPOSED');
    }
    if (params.abortSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const pcm16k = resampleTo16kMono(params.audioSamples, params.sampleRateHz);
    const chunkSamples = Math.max(TARGET_SAMPLE_RATE, Math.round(this.chunkDurationSec * TARGET_SAMPLE_RATE));
    const overlapSamples = Math.round(this.chunkOverlapSec * TARGET_SAMPLE_RATE);
    const totalChunks = Math.max(1, Math.ceil(pcm16k.length / chunkSamples));
    const allFrames: Float32Array[] = [];

    const inputNames = this.session.inputNames;
    const outputNames = this.session.outputNames;
    const primaryInput = inputNames[0] ?? 'input_values';
    const inputLayout = this.resolvePrimaryInputLayout();
    const lengthInput = inputNames.find((n) => n.toLowerCase().includes('len'));

    for (let c = 0; c < totalChunks; c++) {
      if (params.abortSignal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const coreStart = c * chunkSamples;
      const coreEnd = Math.min(pcm16k.length, coreStart + chunkSamples);
      const winStart = c > 0 ? Math.max(0, coreStart - overlapSamples) : coreStart;
      const winEnd = c < totalChunks - 1 ? Math.min(pcm16k.length, coreEnd + overlapSamples) : coreEnd;
      const slice = pcm16k.subarray(winStart, winEnd);
      const createdTensors: { dispose?: () => void }[] = [];

      try {
        const feeds: Record<string, unknown> = {};
        if (inputLayout === 'MEL_80_T' || inputLayout === 'MEL_T_80') {
          const mel = computeLogMelSpectrogram80(slice);
          if (inputLayout === 'MEL_80_T') {
            // Transpose `[T, 80]` -> `[1, 80, T]` expected by NeMo Conformer/FastConformer
            const transposed = new Float32Array(mel.numMelBins * mel.numFrames);
            for (let t = 0; t < mel.numFrames; t++) {
              for (let m = 0; m < mel.numMelBins; m++) {
                transposed[m * mel.numFrames + t] = mel.features[t * mel.numMelBins + m];
              }
            }
            const sigTensor = new ort.Tensor('float32', transposed, [1, mel.numMelBins, mel.numFrames]);
            createdTensors.push(sigTensor);
            feeds[primaryInput] = sigTensor;
          } else {
            const sigTensor = new ort.Tensor('float32', mel.features, [1, mel.numFrames, mel.numMelBins]);
            createdTensors.push(sigTensor);
            feeds[primaryInput] = sigTensor;
          }
          if (lengthInput) {
            const lenTensor = new ort.Tensor('int64', BigInt64Array.from([BigInt(mel.numFrames)]), [1]);
            createdTensors.push(lenTensor);
            feeds[lengthInput] = lenTensor;
          }
        } else {
          const waveTensor = new ort.Tensor('float32', slice, [1, slice.length]);
          createdTensors.push(waveTensor);
          feeds[primaryInput] = waveTensor;
          if (inputNames.includes('attention_mask')) {
            const mask = new BigInt64Array(slice.length).fill(1n);
            const maskTensor = new ort.Tensor('int64', mask, [1, slice.length]);
            createdTensors.push(maskTensor);
            feeds['attention_mask'] = maskTensor;
          }
          if (lengthInput) {
            const lenTensor = new ort.Tensor('int64', BigInt64Array.from([BigInt(slice.length)]), [1]);
            createdTensors.push(lenTensor);
            feeds[lengthInput] = lenTensor;
          }
        }

        const outputs = await this.session.run(feeds);
        if (params.abortSignal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const outKey = outputNames[0] ?? Object.keys(outputs)[0];
        const outTensor = outputs[outKey];
        if (!outTensor || !outTensor.dims || outTensor.dims.length < 2) {
          throw new Error('HAMTA_CTC_OUTPUT_EMPTY: Missing 2D/3D CTC posterior tensor.');
        }

        createdTensors.push(outTensor);
        const dims = outTensor.dims;
        const isChannelFirst =
          dims.length >= 3 &&
          dims[dims.length - 2] === this.vocab.vocabSize &&
          dims[dims.length - 1] !== this.vocab.vocabSize;
        const vocabSize = isChannelFirst ? (dims[dims.length - 2] ?? 0) : (dims[dims.length - 1] ?? 0);
        const numOutFrames = isChannelFirst ? (dims[dims.length - 1] ?? 0) : (dims[dims.length - 2] ?? 0);
        if (vocabSize !== this.vocab.vocabSize) {
          throw new Error(
            `HAMTA_CTC_VOCAB_DIMENSION_MISMATCH: model outputs ${vocabSize} classes, tokens.txt has ${this.vocab.vocabSize}.`,
          );
        }
        if (numOutFrames <= 0) {
          throw new Error('HAMTA_CTC_OUTPUT_EMPTY: Model emitted 0 frames.');
        }

        const raw = outTensor.data;
        const numericData: ArrayLike<number> =
          typeof BigInt64Array !== 'undefined' && raw instanceof BigInt64Array
            ? Array.from(raw, (v) => Number(v))
            : (raw as ArrayLike<number>);

        const winTotalSamples = Math.max(1, winEnd - winStart);
        const trimLeftFrames =
          overlapSamples > 0 && c > 0
            ? Math.min(numOutFrames - 1, Math.round(((coreStart - winStart) / winTotalSamples) * numOutFrames))
            : 0;
        const trimRightFrames =
          overlapSamples > 0 && c < totalChunks - 1
            ? Math.min(
                numOutFrames - trimLeftFrames - 1,
                Math.round(((winEnd - coreEnd) / winTotalSamples) * numOutFrames),
              )
            : 0;

        for (let t = trimLeftFrames; t < numOutFrames - trimRightFrames; t++) {
          if (isChannelFirst) {
            const row = new Float32Array(vocabSize);
            for (let v = 0; v < vocabSize; v++) {
              row[v] = Number(numericData[v * numOutFrames + t]);
            }
            allFrames.push(normalizeLogitsRowToLogProbs(row, 0, vocabSize));
          } else {
            allFrames.push(normalizeLogitsRowToLogProbs(numericData, t * vocabSize, vocabSize));
          }
        }
      } finally {
        for (const t of createdTensors) {
          try {
            t.dispose?.();
          } catch {
            // ignore disposal error on injected mocks
          }
        }
      }

      params.onProgress?.({
        completedChunks: c + 1,
        totalChunks,
      });
    }

    const totalDurationSec = pcm16k.length / TARGET_SAMPLE_RATE;
    const frameStrideSec =
      allFrames.length > 0 && totalDurationSec > 0
        ? Number((totalDurationSec / allFrames.length).toFixed(6))
        : 0.02;

    return {
      logProbsPerFrame: allFrames,
      frameStrideSec,
      blankId: this.vocab.blankId,
      charToVocabId: this.vocab.charToVocabId,
      modelId: this.modelId,
      modelRevision: this.modelRevision,
      frameRateHz: frameStrideSec > 0 ? Number((1 / frameStrideSec).toFixed(3)) : 50,
      vocabKind: 'char',
      audioCoverageSec: totalDurationSec,
      provenance: {
        source: 'USER_LOADED_CTC',
        runtime: 'EXTERNAL_USER_CTC',
        vocabularySize: this.vocab.vocabSize,
        frameCount: allFrames.length,
      },
    };
  }

  public async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    const s = this.session;
    this.session = null;
    if (s?.release) {
      await s.release();
    }
  }
}

/**
 * Validates and parses external precomputed `.ctc.json` acoustic frame evidence.
 */
export function parseExternalCtcEvidenceJson(rawJson: string): CtcLogProbEvidence {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    throw new Error('HAMTA_CTC_JSON_EMPTY');
  }
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('HAMTA_CTC_JSON_INVALID_ROOT');
  }

  const rawMatrix = (parsed.logProbsPerFrame ?? parsed.log_probs ?? parsed.logits) as unknown;
  if (!Array.isArray(rawMatrix) || rawMatrix.length === 0) {
    throw new Error('HAMTA_CTC_JSON_MISSING_FRAMES: logProbsPerFrame must be a non-empty 2D array.');
  }

  const frameStrideSecRaw = Number(parsed.frameStrideSec ?? parsed.frame_stride_sec ?? 0.02);
  if (!Number.isFinite(frameStrideSecRaw) || frameStrideSecRaw <= 0 || frameStrideSecRaw > 1.0) {
    throw new Error(`HAMTA_CTC_JSON_INVALID_STRIDE: ${String(frameStrideSecRaw)}`);
  }

  const blankIdRaw = Number(parsed.blankId ?? parsed.blank_id ?? 0);
  if (!Number.isInteger(blankIdRaw) || blankIdRaw < 0) {
    throw new Error(`HAMTA_CTC_JSON_INVALID_BLANK_ID: ${String(blankIdRaw)}`);
  }

  const charToVocabId = new Map<string, number>();
  const rawVocab = (parsed.charToVocabId ?? parsed.vocab ?? parsed.char_to_vocab_id) as unknown;
  if (Array.isArray(rawVocab)) {
    rawVocab.forEach((entry, idx) => {
      if (Array.isArray(entry) && entry.length >= 2) {
        const ch = String(entry[0]);
        const id = Number(entry[1]);
        if (ch && Number.isInteger(id) && id >= 0) charToVocabId.set(ch, id);
      } else if (typeof entry === 'string' && entry.length > 0 && idx !== blankIdRaw) {
        charToVocabId.set(entry, idx);
      }
    });
  } else if (rawVocab && typeof rawVocab === 'object') {
    for (const [k, v] of Object.entries(rawVocab as Record<string, unknown>)) {
      const id = Number(v);
      if (k && Number.isInteger(id) && id >= 0 && id !== blankIdRaw) {
        charToVocabId.set(k, id);
      }
    }
  }

  if (charToVocabId.size === 0) {
    throw new Error('HAMTA_CTC_JSON_MISSING_VOCAB: Non-empty charToVocabId/vocab is required.');
  }

  const expectedCols = Array.isArray(rawMatrix[0]) ? (rawMatrix[0] as unknown[]).length : 0;
  if (expectedCols === 0) {
    throw new Error('HAMTA_CTC_JSON_EMPTY_VOCAB_AXIS');
  }

  const logProbsPerFrame: Float32Array[] = [];
  for (let f = 0; f < rawMatrix.length; f++) {
    const row = rawMatrix[f];
    if (!Array.isArray(row) || row.length !== expectedCols) {
      throw new Error(`HAMTA_CTC_JSON_RAGGED_FRAME: frame ${f} has mismatched column width.`);
    }
    for (let v = 0; v < expectedCols; v++) {
      if (typeof row[v] !== 'number' || !Number.isFinite(row[v])) {
        throw new Error(`HAMTA_CTC_JSON_NON_FINITE: non-finite score at [${f}][${v}].`);
      }
    }
    logProbsPerFrame.push(normalizeLogitsRowToLogProbs(row as number[], 0, expectedCols));
  }

  return {
    logProbsPerFrame,
    frameStrideSec: frameStrideSecRaw,
    blankId: blankIdRaw,
    charToVocabId,
    modelId:
      typeof parsed.modelId === 'string' && parsed.modelId.trim()
        ? parsed.modelId.trim()
        : 'external-ctc-json',
    modelRevision:
      typeof parsed.modelRevision === 'string' && parsed.modelRevision.trim()
        ? parsed.modelRevision.trim()
        : 'external',
    frameRateHz: Number((1 / frameStrideSecRaw).toFixed(3)),
    vocabKind: 'char',
    provenance: {
      source: 'USER_LOADED_CTC',
      runtime: 'EXTERNAL_USER_CTC',
      vocabularySize: expectedCols,
      frameCount: logProbsPerFrame.length,
    },
  };
}
