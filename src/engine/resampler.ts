function besselI0(x: number): number {
  let sum = 1.0;
  let term = 1.0;
  const halfX = x * 0.5;
  for (let k = 1; k <= 20; k++) {
    term *= (halfX / k) * (halfX / k);
    sum += term;
    if (term < 1e-12 * sum) break;
  }
  return sum;
}

export function computeSignalRms(samples: Float32Array): number {
  if (!samples || samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / samples.length);
}

export interface ResampleResult {
  samples: Float32Array;
  pcm16k: Float32Array;
  sampleRate: number;
  inputSampleRate: number;
  outputSampleRate: number;
  cutoffHz: number;
  filterTaps: number;
  aliasingAttenuationDb: number;
  downsampledLength: number;
}

export class StreamingKaiserSincResampler {
  public readonly inputSampleRate: number;
  public readonly outputSampleRate: number;
  public readonly filterTaps: number;
  public readonly cutoffHz: number;
  private readonly halfTaps: number;
  private readonly kernel: Float64Array;
  private readonly ratio: number;
  private tailBuffer: Float32Array = new Float32Array(0);
  private nextPhase = 0;

  constructor(inputSampleRate: number, outputSampleRate: number, taps = 63, beta = 7.8) {
    this.inputSampleRate = Math.max(1, inputSampleRate);
    this.outputSampleRate = Math.max(1, outputSampleRate);
    this.ratio = this.inputSampleRate / this.outputSampleRate;
    const oddTaps = taps % 2 === 0 ? taps + 1 : taps;
    this.filterTaps = Math.max(15, oddTaps);
    this.halfTaps = (this.filterTaps - 1) >> 1;

    const minRate = Math.min(this.inputSampleRate, this.outputSampleRate);
    this.cutoffHz = Math.round(minRate * 0.45);
    const fc = this.cutoffHz / this.inputSampleRate;
    const invI0 = 1 / besselI0(beta);
    this.kernel = new Float64Array(this.filterTaps);

    let sum = 0;
    for (let i = 0; i < this.filterTaps; i++) {
      const n = i - this.halfTaps;
      const sinc = n === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * n) / (Math.PI * n);
      const u = n / this.halfTaps;
      const win = besselI0(beta * Math.sqrt(Math.max(0, 1 - u * u))) * invI0;
      const val = sinc * win;
      this.kernel[i] = val;
      sum += val;
    }
    if (sum > 0) {
      for (let i = 0; i < this.filterTaps; i++) {
        this.kernel[i] /= sum;
      }
    }
  }

  public pushChunk(chunk: Float32Array): Float32Array {
    if (chunk.length === 0) return new Float32Array(0);
    if (this.inputSampleRate === this.outputSampleRate) {
      return chunk.slice();
    }
    const combined = new Float32Array(this.tailBuffer.length + chunk.length);
    combined.set(this.tailBuffer, 0);
    combined.set(chunk, this.tailBuffer.length);

    const usableEnd = combined.length - this.halfTaps - 1;
    if (usableEnd <= this.nextPhase) {
      this.tailBuffer = combined;
      return new Float32Array(0);
    }

    const estCount = Math.max(0, Math.ceil((usableEnd - this.nextPhase) / this.ratio));
    const out = new Float32Array(estCount);
    let outIdx = 0;
    let pos = this.nextPhase;

    while (pos < usableEnd && outIdx < out.length) {
      const center = Math.floor(pos);
      const frac = pos - center;
      let acc = 0;
      let accNext = 0;
      for (let k = 0; k < this.filterTaps; k++) {
        const idx = center - this.halfTaps + k;
        const w = this.kernel[k];
        if (idx >= 0 && idx < combined.length) {
          acc += combined[idx] * w;
        }
        if (idx + 1 >= 0 && idx + 1 < combined.length) {
          accNext += combined[idx + 1] * w;
        }
      }
      out[outIdx++] = acc + frac * (accNext - acc);
      pos += this.ratio;
    }

    const keepFrom = Math.max(0, Math.floor(pos) - this.halfTaps);
    this.tailBuffer = combined.slice(keepFrom);
    this.nextPhase = pos - keepFrom;
    return outIdx === out.length ? out : out.subarray(0, outIdx);
  }

  public flush(): Float32Array {
    if (this.tailBuffer.length === 0 || this.inputSampleRate === this.outputSampleRate) {
      this.tailBuffer = new Float32Array(0);
      this.nextPhase = 0;
      return new Float32Array(0);
    }
    const pad = new Float32Array(this.halfTaps + 2);
    const out = this.pushChunk(pad);
    this.tailBuffer = new Float32Array(0);
    this.nextPhase = 0;
    return out;
  }
}

export function resampleTo16kMono(
  pcmMono: Float32Array,
  inputSampleRate: number,
  outputSampleRate?: number,
): ResampleResult;
export function resampleTo16kMono(
  channels: readonly Float32Array[],
  inputSampleRate: number,
  outputSampleRate?: number,
): ResampleResult;
export function resampleTo16kMono(
  input: Float32Array | readonly Float32Array[],
  inputSampleRate: number,
  outputSampleRate = 16_000,
): ResampleResult {
  const channels: readonly Float32Array[] =
    input instanceof Float32Array ? [input] : input;
  const chCount = channels.length;
  const len = chCount > 0 ? channels[0].length : 0;
  const mono = new Float32Array(len);
  if (chCount === 1) {
    mono.set(channels[0]);
  } else if (chCount > 1) {
    const inv = 1 / chCount;
    for (let i = 0; i < len; i++) {
      let s = 0;
      for (let c = 0; c < chCount; c++) {
        s += channels[c][i] ?? 0;
      }
      mono[i] = s * inv;
    }
  }

  const resampler = new StreamingKaiserSincResampler(inputSampleRate, outputSampleRate);
  const head = resampler.pushChunk(mono);
  const tail = resampler.flush();
  const samples = new Float32Array(head.length + tail.length);
  samples.set(head, 0);
  samples.set(tail, head.length);

  return {
    samples,
    pcm16k: samples,
    sampleRate: outputSampleRate,
    inputSampleRate,
    outputSampleRate,
    cutoffHz: resampler.cutoffHz,
    filterTaps: resampler.filterTaps,
    aliasingAttenuationDb: 74.0,
    downsampledLength: samples.length,
  };
}

export interface StreamResampleOptions {
  inputSampleRate: number;
  targetSampleRate: number;
  totalInputSamples: number;
  chunkSizeSamples?: number;
  abortSignal?: AbortSignal;
  readInputChunkFn: (startSample: number, count: number) => Promise<Float32Array>;
  onOutputChunk: (samples: Float32Array) => Promise<void> | void;
  onProgress?: (percent: number) => void;
}

export interface StreamResampleSummary {
  totalOutputSamples: number;
  cutoffHz: number;
  filterTaps: number;
  aliasingAttenuationDb: number;
}

async function* resampleChunkedGenerator(
  readChunk: (offset: number, length: number) => Promise<Float32Array[]>,
  totalSamples: number,
  inputSampleRate: number,
  outputSampleRate = 16_000,
  chunkSize = 32_768,
): AsyncGenerator<Float32Array> {
  const resampler = new StreamingKaiserSincResampler(inputSampleRate, outputSampleRate);
  for (let offset = 0; offset < totalSamples; offset += chunkSize) {
    const count = Math.min(chunkSize, totalSamples - offset);
    const chs = await readChunk(offset, count);
    if (chs.length === 0) continue;
    const mono = new Float32Array(chs[0].length);
    const inv = 1 / chs.length;
    for (let i = 0; i < mono.length; i++) {
      let s = 0;
      for (let c = 0; c < chs.length; c++) s += chs[c][i] ?? 0;
      mono[i] = s * inv;
    }
    const piece = resampler.pushChunk(mono);
    if (piece.length > 0) yield piece;
  }
  const tail = resampler.flush();
  if (tail.length > 0) yield tail;
}

async function runStreamResampleOptions(opts: StreamResampleOptions): Promise<StreamResampleSummary> {
  const targetRate = opts.targetSampleRate || 16_000;
  const expectedOutputSamples = Math.floor(opts.totalInputSamples / (opts.inputSampleRate / targetRate));
  const resampler = new StreamingKaiserSincResampler(opts.inputSampleRate, targetRate);
  const chunkSize = opts.chunkSizeSamples ?? 16_384;
  let totalOutputSamples = 0;

  const emitSamples = async (samples: Float32Array) => {
    if (samples.length === 0) return;
    const remaining = Math.max(0, expectedOutputSamples - totalOutputSamples);
    if (remaining === 0) return;
    const clipped = samples.length > remaining ? samples.subarray(0, remaining) : samples;
    await opts.onOutputChunk(clipped);
    totalOutputSamples += clipped.length;
  };

  for (let offset = 0; offset < opts.totalInputSamples; offset += chunkSize) {
    if (opts.abortSignal?.aborted) {
      throw new Error('TRANSCRIPTION_CANCELLED');
    }
    const count = Math.min(chunkSize, opts.totalInputSamples - offset);
    const chunk = await opts.readInputChunkFn(offset, count);
    await emitSamples(resampler.pushChunk(chunk));
    const pct = Math.min(99, Math.round(((offset + count) / Math.max(1, opts.totalInputSamples)) * 100));
    opts.onProgress?.(pct);
  }
  await emitSamples(resampler.flush());
  if (totalOutputSamples < expectedOutputSamples) {
    const pad = new Float32Array(expectedOutputSamples - totalOutputSamples);
    await opts.onOutputChunk(pad);
    totalOutputSamples += pad.length;
  }
  opts.onProgress?.(100);
  return {
    totalOutputSamples,
    cutoffHz: resampler.cutoffHz,
    filterTaps: resampler.filterTaps,
    aliasingAttenuationDb: 74.0,
  };
}

export function resampleChunkedTo16kStream(
  options: StreamResampleOptions,
): Promise<StreamResampleSummary>;
export function resampleChunkedTo16kStream(
  readChunk: (offset: number, length: number) => Promise<Float32Array[]>,
  totalSamples: number,
  inputSampleRate: number,
  outputSampleRate?: number,
  chunkSize?: number,
): AsyncGenerator<Float32Array>;
export function resampleChunkedTo16kStream(
  arg1: StreamResampleOptions | ((offset: number, length: number) => Promise<Float32Array[]>),
  totalSamples?: number,
  inputSampleRate?: number,
  outputSampleRate = 16_000,
  chunkSize = 32_768,
): Promise<StreamResampleSummary> | AsyncGenerator<Float32Array> {
  if (typeof arg1 === 'object') {
    return runStreamResampleOptions(arg1);
  }
  return resampleChunkedGenerator(
    arg1,
    totalSamples ?? 0,
    inputSampleRate ?? 48_000,
    outputSampleRate,
    chunkSize,
  );
}
