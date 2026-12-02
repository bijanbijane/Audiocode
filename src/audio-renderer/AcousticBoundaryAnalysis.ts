import type { SampleIndex, SampleRate } from '../contracts/timebase.contract';

export type AlignmentPrecision =
  | 'model_timestamps'
  | 'ctc_frame_aligned'
  | 'distributed_segment'
  | 'forced_aligned';

export interface BoundaryEvidence {
  readonly boundarySample: SampleIndex;
  readonly rmsDb: number;
  readonly peakAmplitude: number;
  readonly shortTermEnergyVariationDb: number;
  readonly lowEnergyDurationSamples: number;
  readonly transientActivity: boolean;
  readonly speechActivityAvailable: boolean;
  readonly speechActivity: boolean;
  readonly alignmentPrecision: AlignmentPrecision | null;
  readonly uncertaintySamples: number;
  readonly notes: readonly string[];
}

export interface ProtectedSourceInterval {
  readonly startSample: SampleIndex;
  readonly endSample: SampleIndex;
  readonly trackId: string;
  readonly kind: 'WORD' | 'SPEECH_EVENT' | 'CROSSTALK' | 'BREATH';
}

export interface AcousticBoundaryAnalysisResult {
  readonly analysisRevision: string;
  readonly sourceAudioId: string;
  readonly sourceAudioHash: string;
  readonly sampleRate: SampleRate;
  readonly channelCount: number;
  readonly startBoundary: BoundaryEvidence;
  readonly endBoundary: BoundaryEvidence;
  readonly protectedIntervals: readonly ProtectedSourceInterval[];
}

export interface AcousticBoundaryAnalysisConfig {
  readonly windowSamples: number;
  readonly lowEnergyDbfs: number;
  readonly transientThreshold: number;
}

export const DEFAULT_ACOUSTIC_BOUNDARY_CONFIG: Readonly<AcousticBoundaryAnalysisConfig> =
  Object.freeze({
    windowSamples: 480,
    lowEnergyDbfs: -42,
    transientThreshold: 0.18,
  });

function clampIndex(value: number, length: number): number {
  return Math.max(0, Math.min(length, Math.trunc(value)));
}

export function analyzeAcousticBoundary(params: {
  readonly channels: readonly Float32Array[];
  readonly absoluteBoundarySample: SampleIndex;
  readonly windowBoundarySample: SampleIndex;
  readonly windowLength: number;
  readonly sampleRate: SampleRate;
  readonly alignmentPrecision?: AlignmentPrecision;
  readonly config?: Partial<AcousticBoundaryAnalysisConfig>;
}): BoundaryEvidence {
  const config = { ...DEFAULT_ACOUSTIC_BOUNDARY_CONFIG, ...params.config };
  const windowSamples = Math.max(
    16,
    Math.min(32768, Math.trunc(config.windowSamples)),
  );
  const localLength = params.channels.length > 0
    ? Math.min(...params.channels.map((channel) => channel.length))
    : 0;
  if (localLength === 0) {
    return {
      boundarySample: params.absoluteBoundarySample,
      rmsDb: -96,
      peakAmplitude: 0,
      shortTermEnergyVariationDb: 0,
      lowEnergyDurationSamples: 0,
      transientActivity: false,
      speechActivityAvailable: false,
      speechActivity: false,
      alignmentPrecision: params.alignmentPrecision ?? null,
      uncertaintySamples: windowSamples,
      notes: ['Channel data unavailable.'],
    };
  }

  const center = clampIndex(params.windowBoundarySample, localLength);
  const start = Math.max(0, center - windowSamples);
  const end = Math.min(localLength, center + windowSamples);
  let sumSq = 0;
  let peak = 0;
  let count = 0;
  let previousMagnitude = 0;
  let transientCount = 0;
  let lowEnergyCount = 0;
  const shortBlocks: number[] = [];

  for (let blockStart = start; blockStart < end; blockStart += 32) {
    const blockEnd = Math.min(end, blockStart + 32);
    let blockSumSq = 0;
    let blockCount = 0;
    for (let c = 0; c < params.channels.length; c++) {
      const channel = params.channels[c];
      for (let i = blockStart; i < blockEnd; i++) {
        const value = Number.isFinite(channel[i]) ? channel[i] : 0;
        const magnitude = Math.abs(value);
        blockSumSq += value * value;
        blockCount++;
        sumSq += value * value;
        count++;
        if (magnitude > peak) peak = magnitude;
        if (previousMagnitude > 0 && Math.abs(magnitude - previousMagnitude) > config.transientThreshold) {
          transientCount++;
        }
        previousMagnitude = magnitude;
        if (magnitude < 0.007943) lowEnergyCount++;
      }
    }
    const blockRms = blockCount > 0 ? Math.sqrt(blockSumSq / blockCount) : 0;
    shortBlocks.push(blockRms > 0 ? 20 * Math.log10(blockRms) : -96);
  }

  const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
  const rmsDb = rms > 1e-6 ? Math.max(-96, 20 * Math.log10(rms)) : -96;
  const variation = shortBlocks.length > 1
    ? Math.max(...shortBlocks) - Math.min(...shortBlocks)
    : 0;

  const uncertaintySamples =
    params.alignmentPrecision === 'forced_aligned'
      ? Math.round(params.sampleRate * 0.005)
      : params.alignmentPrecision === 'model_timestamps' ||
          params.alignmentPrecision === 'ctc_frame_aligned'
        ? Math.round(params.sampleRate * 0.020)
        : params.alignmentPrecision === 'distributed_segment'
          ? Math.round(params.sampleRate * 0.100)
          : Math.round(params.sampleRate * 0.150);

  const lowEnergyDurationSamples = lowEnergyCount;
  return {
    boundarySample: params.absoluteBoundarySample,
    rmsDb,
    peakAmplitude: peak,
    shortTermEnergyVariationDb: Number(variation.toFixed(3)),
    lowEnergyDurationSamples,
    transientActivity: transientCount > 2,
    speechActivityAvailable: params.channels.length > 0,
    speechActivity: rmsDb > config.lowEnergyDbfs,
    alignmentPrecision: params.alignmentPrecision ?? null,
    uncertaintySamples,
    notes: Object.freeze(
      params.alignmentPrecision
        ? [`Alignment precision: ${params.alignmentPrecision}.`]
        : ['Alignment precision unavailable.'],
    ),
  };
}
