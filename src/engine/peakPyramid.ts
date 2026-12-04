import { PeakLevel, PeakPyramid } from '../contracts/v1_2';
import type { MemoryBudgetManager, MemoryReservation } from '../runtime/memory/MemoryBudgetManager';

const DEFAULT_BIN_SIZES = [64, 256, 1024, 4096] as const;

/**
 * Computes Multi-Resolution Peak Pyramid (LOD) in streaming chunks
 * so multi-hour waveforms render at 60fps from OPFS without holding full PCM in RAM.
 */
export function buildPeakPyramid(
  assetId: string,
  channels: Float32Array[],
  sampleRate: number,
  binSizes: readonly number[] = DEFAULT_BIN_SIZES,
): PeakPyramid {
  if (!Array.isArray(channels) || channels.length === 0) {
    return { assetId, sampleRate, totalSamples: 0, levels: [] };
  }

  let totalSamples = channels[0]?.length ?? 0;
  for (let c = 1; c < channels.length; c++) {
    const len = channels[c]?.length ?? 0;
    if (len < totalSamples) totalSamples = len;
  }

  const levels: PeakLevel[] = [];

  if (totalSamples === 0) {
    return { assetId, sampleRate, totalSamples: 0, levels: [] };
  }

  for (const rawBinSize of binSizes) {
    if (!Number.isFinite(rawBinSize) || rawBinSize < 1) continue;
    const binSize = Math.floor(rawBinSize);
    const numBins = Math.ceil(totalSamples / binSize);
    const minArr = new Float32Array(numBins);
    const maxArr = new Float32Array(numBins);
    const rmsArr = new Float32Array(numBins);

    for (let b = 0; b < numBins; b++) {
      const start = b * binSize;
      const end = Math.min(totalSamples, start + binSize);
      let minVal = Number.POSITIVE_INFINITY;
      let maxVal = Number.NEGATIVE_INFINITY;
      let sumSq = 0;
      let count = 0;

      for (let i = start; i < end; i++) {
        // Mono-folded peak across channels with non-finite sanitization
        let sampleSum = 0;
        let validCh = 0;
        for (let c = 0; c < channels.length; c++) {
          const v = channels[c][i];
          if (Number.isFinite(v)) {
            sampleSum += v;
            validCh++;
          }
        }
        const sample = validCh > 0 ? sampleSum / validCh : 0;
        if (sample < minVal) minVal = sample;
        if (sample > maxVal) maxVal = sample;
        sumSq += sample * sample;
        count++;
      }

      minArr[b] = count > 0 && Number.isFinite(minVal) ? minVal : 0;
      maxArr[b] = count > 0 && Number.isFinite(maxVal) ? maxVal : 0;
      rmsArr[b] = count > 0 ? Math.sqrt(sumSq / count) : 0;
    }

    levels.push({
      samplesPerBin: binSize,
      min: minArr,
      max: maxArr,
      rms: rmsArr,
    });
  }

  return {
    assetId,
    sampleRate,
    totalSamples,
    levels,
  };
}

/** Selects optimal LOD level for the requested samples-per-pixel viewport zoom */
export function selectPeakLevel(pyramid: PeakPyramid, samplesPerPixel: number): PeakLevel | null {
  if (pyramid.levels.length === 0) return null;
  let chosen = pyramid.levels[0];
  for (const level of pyramid.levels) {
    if (level.samplesPerBin <= Math.max(1, samplesPerPixel * 0.75)) {
      chosen = level;
    }
  }
  return chosen;
}

/**
 * Incrementally computes a Multi-Resolution PeakPyramid across streaming PCM chunks
 * without retaining full-file audio in JavaScript memory.
 */
export class StreamingPeakPyramidBuilder {
  private readonly levelStates: Array<{
    binSize: number;
    mins: number[];
    maxs: number[];
    rmss: number[];
    curMin: number;
    curMax: number;
    curSumSq: number;
    curCount: number;
  }>;
  private totalSamples = 0;
  private readonly expectedSampleCount?: number;
  private finalizedPyramid: PeakPyramid | null = null;
  private reservation: MemoryReservation | null = null;

  constructor(
    private readonly assetId: string,
    private readonly sampleRate: number,
    binSizes: readonly number[] = DEFAULT_BIN_SIZES,
    options?: {
      readonly memoryBudgetManager?: MemoryBudgetManager;
      readonly expectedSampleCount?: number;
    },
  ) {
    const validBinSizes = binSizes
      .filter((bs) => Number.isFinite(bs) && bs >= 1)
      .map((bs) => Math.floor(bs));
    const effectiveBinSizes = validBinSizes.length > 0 ? validBinSizes : [...DEFAULT_BIN_SIZES];
    this.expectedSampleCount = options?.expectedSampleCount;
    if (options?.memoryBudgetManager && options.expectedSampleCount !== undefined) {
      if (!Number.isSafeInteger(options.expectedSampleCount) || options.expectedSampleCount <= 0) {
        throw new RangeError('Expected peak-pyramid sample count must be a positive safe integer.');
      }
      const binCount = effectiveBinSizes.reduce(
        (sum, binSize) => sum + Math.ceil(options.expectedSampleCount! / binSize),
        0,
      );
      const estimatedBytes = binCount * 36;
      if (!Number.isSafeInteger(estimatedBytes) || estimatedBytes <= 0) {
        throw new RangeError('Peak-pyramid memory estimate exceeds safe integer bounds.');
      }
      this.reservation = options.memoryBudgetManager.reserve({
        owner: `peak-pyramid:${assetId}`,
        category: 'audio-cache',
        bytes: estimatedBytes,
        priority: 'normal',
      });
    }

    this.levelStates = effectiveBinSizes.map(
      (binSize) => ({
        binSize,
        mins: [],
        maxs: [],
        rmss: [],
        curMin: Number.POSITIVE_INFINITY,
        curMax: Number.NEGATIVE_INFINITY,
        curSumSq: 0,
        curCount: 0,
      }),
    );
  }

  public pushMonoChunk(samples: Float32Array): void {
    if (samples.length === 0) return;
    if (
      this.expectedSampleCount !== undefined &&
      this.totalSamples + samples.length > this.expectedSampleCount
    ) {
      throw new RangeError('Peak-pyramid input exceeded its admitted sample count.');
    }
    this.finalizedPyramid = null;
    this.totalSamples += samples.length;

    for (const st of this.levelStates) {
      for (let i = 0; i < samples.length; i++) {
        const raw = samples[i];
        const s = Number.isFinite(raw) ? raw : 0;
        if (s < st.curMin) st.curMin = s;
        if (s > st.curMax) st.curMax = s;
        st.curSumSq += s * s;
        st.curCount++;

        if (st.curCount >= st.binSize) {
          st.mins.push(Number.isFinite(st.curMin) ? st.curMin : 0);
          st.maxs.push(Number.isFinite(st.curMax) ? st.curMax : 0);
          st.rmss.push(Math.sqrt(st.curSumSq / st.curCount));
          st.curMin = Number.POSITIVE_INFINITY;
          st.curMax = Number.NEGATIVE_INFINITY;
          st.curSumSq = 0;
          st.curCount = 0;
        }
      }
    }
  }

  public finalize(): PeakPyramid {
    if (this.finalizedPyramid) return this.finalizedPyramid;
    if (this.totalSamples === 0) {
      this.finalizedPyramid = {
        assetId: this.assetId,
        sampleRate: this.sampleRate,
        totalSamples: 0,
        levels: [],
      };
      return this.finalizedPyramid;
    }

    const levels: PeakLevel[] = this.levelStates.map((st) => {
      const hasPartial = st.curCount > 0;
      const outLen = st.mins.length + (hasPartial ? 1 : 0);
      const min = new Float32Array(outLen);
      const max = new Float32Array(outLen);
      const rms = new Float32Array(outLen);
      for (let i = 0; i < st.mins.length; i++) {
        min[i] = st.mins[i];
        max[i] = st.maxs[i];
        rms[i] = st.rmss[i];
      }
      if (hasPartial) {
        min[st.mins.length] = Number.isFinite(st.curMin) ? st.curMin : 0;
        max[st.maxs.length] = Number.isFinite(st.curMax) ? st.curMax : 0;
        rms[st.rmss.length] = Math.sqrt(st.curSumSq / st.curCount);
      }
      return {
        samplesPerBin: st.binSize,
        min,
        max,
        rms,
      };
    });

    this.finalizedPyramid = {
      assetId: this.assetId,
      sampleRate: this.sampleRate,
      totalSamples: this.totalSamples,
      levels,
    };
    return this.finalizedPyramid;
  }

  public takeMemoryReservation(): MemoryReservation | null {
    const reservation = this.reservation;
    this.reservation = null;
    return reservation;
  }

  public dispose(memoryBudgetManager?: MemoryBudgetManager): void {
    if (this.reservation && memoryBudgetManager) {
      memoryBudgetManager.release(this.reservation);
    }
    this.reservation = null;
    for (const state of this.levelStates) {
      state.mins = [];
      state.maxs = [];
      state.rmss = [];
    }
  }
}

