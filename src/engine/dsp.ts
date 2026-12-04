import type { FlickRange, ProsodicBoundaryDetail } from '../contracts/v1_2';
import { flicksToSamples, samplesToFlicks } from './timebase';

function findLocalMinimumEnergySample(
  pcm: Float32Array,
  centerSample: number,
  radiusSamples: number,
): number {
  const start = Math.max(0, centerSample - radiusSamples);
  const end = Math.min(pcm.length - 1, centerSample + radiusSamples);
  let bestIdx = Math.max(0, Math.min(pcm.length - 1, centerSample));
  let bestEnergy = Infinity;

  const win = 32;
  for (let idx = start; idx <= end; idx++) {
    let e = 0;
    const wStart = Math.max(0, idx - win);
    const wEnd = Math.min(pcm.length - 1, idx + win);
    for (let j = wStart; j <= wEnd; j++) {
      e += pcm[j] * pcm[j];
    }
    if (e < bestEnergy) {
      bestEnergy = e;
      bestIdx = idx;
    }
  }
  return bestIdx;
}

function snapSampleToZeroCrossing(
  pcm: Float32Array,
  centerSample: number,
  radiusSamples: number,
): { sample: number; adjusted: boolean } {
  const start = Math.max(1, centerSample - radiusSamples);
  const end = Math.min(pcm.length - 1, centerSample + radiusSamples);
  let bestIdx = centerSample;
  let bestDist = Infinity;
  let adjusted = false;

  for (let i = start; i <= end; i++) {
    const prev = pcm[i - 1];
    const curr = pcm[i];
    if ((prev <= 0 && curr >= 0) || (prev >= 0 && curr <= 0)) {
      const dist = Math.abs(i - centerSample);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
        adjusted = true;
      }
    }
  }
  return { sample: bestIdx, adjusted };
}

export function refinePersianCutBoundary(
  pcm: Float32Array,
  sampleRate: number,
  rawRange: FlickRange,
  opts?: {
    readonly microCrossfadeMs?: number;
    readonly trailingEzafeRisk?: boolean;
    readonly trailingEzafeWord?: string;
  },
): ProsodicBoundaryDetail {
  const microCrossfadeMs = opts?.microCrossfadeMs ?? 10;
  if (!pcm || pcm.length < 4 || sampleRate <= 0) {
    return {
      rawRange,
      snappedRange: rawRange,
      rmsValleyShiftMs: 0,
      zeroCrossingAdjusted: false,
      microCrossfadeMs,
      pitchPlateauDetected: false,
      trailingEzafeRisk: Boolean(opts?.trailingEzafeRisk),
      trailingEzafeWord: opts?.trailingEzafeWord,
      reasonFa: 'مرز بدون تغییر (داده صوتی در دسترس نیست)',
    };
  }

  const rawStartSample = Math.max(0, Math.min(pcm.length - 2, flicksToSamples(rawRange.startFlicks, sampleRate)));
  const rawEndSample = Math.max(rawStartSample + 1, Math.min(pcm.length - 1, flicksToSamples(rawRange.endFlicks, sampleRate)));

  const valleyRadius = Math.min(Math.round(sampleRate * 0.02), Math.max(16, Math.floor((rawEndSample - rawStartSample) * 0.15)));
  const zcRadius = Math.round(sampleRate * 0.005);

  const valleyStart = findLocalMinimumEnergySample(pcm, rawStartSample, valleyRadius);
  const valleyEnd = findLocalMinimumEnergySample(pcm, rawEndSample, valleyRadius);
  const zcStart = snapSampleToZeroCrossing(pcm, valleyStart, zcRadius);
  const zcEnd = snapSampleToZeroCrossing(pcm, valleyEnd, zcRadius);

  const snappedStart = Math.min(zcStart.sample, zcEnd.sample - 1);
  const snappedEnd = Math.max(snappedStart + 1, zcEnd.sample);

  const snappedRange: FlickRange = {
    startFlicks: samplesToFlicks(snappedStart, sampleRate),
    endFlicks: samplesToFlicks(snappedEnd, sampleRate),
  };

  const rmsValleyShiftMs = Number((((snappedStart - rawStartSample) / sampleRate) * 1000).toFixed(2));

  return {
    rawRange,
    snappedRange,
    rmsValleyShiftMs,
    zeroCrossingAdjusted: zcStart.adjusted || zcEnd.adjusted,
    microCrossfadeMs,
    pitchPlateauDetected: false,
    trailingEzafeRisk: Boolean(opts?.trailingEzafeRisk),
    trailingEzafeWord: opts?.trailingEzafeWord,
    reasonFa: 'اسنپ مرز برش به دره انرژی و نقطه عبور از صفر با Micro-Crossfade',
  };
}
