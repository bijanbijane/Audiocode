import type { PeakLevel, PeakPyramid } from '../contracts/v1_2';

const DEFAULT_BIN_SIZES = [64, 256, 1024, 4096];

export function buildPeakPyramid(
  pcm: Float32Array,
  sampleRate: number,
): PeakPyramid;
export function buildPeakPyramid(
  assetId: string,
  channels: readonly Float32Array[],
  sampleRate: number,
): PeakPyramid;
export function buildPeakPyramid(
  arg1: string | Float32Array,
  arg2: readonly Float32Array[] | number,
  arg3?: number,
): PeakPyramid {
  const assetId = typeof arg1 === 'string' ? arg1 : 'asset_local';
  const channels = typeof arg1 === 'string' ? (arg2 as readonly Float32Array[]) : [arg1];
  const sampleRate = typeof arg1 === 'string' ? (arg3 as number) : (arg2 as number);
  const totalSamples = channels[0]?.length ?? 0;
  const levels: PeakLevel[] = [];

  for (const samplesPerBin of DEFAULT_BIN_SIZES) {
    const numBins = Math.max(1, Math.ceil(totalSamples / samplesPerBin));
    const min = new Float32Array(numBins);
    const max = new Float32Array(numBins);
    const rms = new Float32Array(numBins);

    if (totalSamples > 0 && channels.length > 0) {
      const chCount = channels.length;
      for (let b = 0; b < numBins; b++) {
        const start = b * samplesPerBin;
        const end = Math.min(totalSamples, start + samplesPerBin);
        let lo = Infinity;
        let hi = -Infinity;
        let sumSq = 0;
        let count = 0;
        for (let i = start; i < end; i++) {
          let v = 0;
          for (let c = 0; c < chCount; c++) {
            v += channels[c][i] ?? 0;
          }
          v /= chCount;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
          sumSq += v * v;
          count++;
        }
        min[b] = count > 0 ? lo : 0;
        max[b] = count > 0 ? hi : 0;
        rms[b] = count > 0 ? Math.sqrt(sumSq / count) : 0;
      }
    }
    levels.push({ samplesPerBin, min, max, rms });
  }

  return {
    assetId,
    sampleRate,
    totalSamples,
    levels,
  };
}

export function selectPeakLevel(
  pyramid: PeakPyramid,
  samplesPerPixel: number,
): PeakLevel {
  if (!pyramid.levels || pyramid.levels.length === 0) {
    return {
      samplesPerBin: 64,
      min: new Float32Array(0),
      max: new Float32Array(0),
      rms: new Float32Array(0),
    };
  }
  let chosen = pyramid.levels[0];
  for (const lvl of pyramid.levels) {
    if (lvl.samplesPerBin <= samplesPerPixel) {
      chosen = lvl;
    }
  }
  return chosen;
}
