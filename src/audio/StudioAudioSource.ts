/**
 * AC-07-003: bounded AudioSource for Studio ASR — long files must not keep full PCM resident.
 */

export const SHORT_CLIP_MAX_SAMPLES = 16_000 * 60; // 60s @ 16k mono float samples
export const SHORT_CLIP_MAX_BYTES = SHORT_CLIP_MAX_SAMPLES * 4;

export interface StudioAudioSource {
  readonly totalSamples: number;
  readonly sampleRateHz: number;
  readonly isShortClipResident: boolean;
  /** Peak retained PCM samples held by this source (for tests). */
  peakRetainedSamples(): number;
  readRange(startSample: number, count: number): Promise<Float32Array>;
  /** Optional full view — only available under short-clip ceiling. */
  tryGetResidentPcm(): Float32Array | null;
  dispose(): void;
}

export function createResidentShortClipSource(params: {
  readonly pcm: Float32Array;
  readonly sampleRateHz: number;
}): StudioAudioSource {
  if (params.pcm.length > SHORT_CLIP_MAX_SAMPLES) {
    throw new Error(
      `SHORT_CLIP_CEILING_EXCEEDED: resident PCM limited to ${SHORT_CLIP_MAX_SAMPLES} samples`,
    );
  }
  let peak = params.pcm.length;
  return {
    totalSamples: params.pcm.length,
    sampleRateHz: params.sampleRateHz,
    isShortClipResident: true,
    peakRetainedSamples: () => peak,
    async readRange(startSample, count) {
      const safeStart = Math.max(0, Math.min(params.pcm.length, Math.floor(startSample)));
      const safeEnd = Math.max(safeStart, Math.min(params.pcm.length, safeStart + Math.floor(count)));
      const view = params.pcm.subarray(safeStart, safeEnd);
      peak = Math.max(peak, view.length);
      return view;
    },
    tryGetResidentPcm: () => params.pcm,
    dispose() {
      /* retained until GC of caller */
    },
  };
}

export function createWindowedBrokerAudioSource(params: {
  readonly totalSamples: number;
  readonly sampleRateHz: number;
  readonly readRemoteRange: (
    startSample: number,
    count: number,
  ) => Promise<Float32Array>;
}): StudioAudioSource {
  let peak = 0;
  let lastWindow: Float32Array | null = null;
  return {
    totalSamples: params.totalSamples,
    sampleRateHz: params.sampleRateHz,
    isShortClipResident: false,
    peakRetainedSamples: () => peak,
    async readRange(startSample, count) {
      const safeStart = Math.max(0, Math.min(params.totalSamples, Math.floor(startSample)));
      const safeCount = Math.max(0, Math.min(params.totalSamples - safeStart, Math.floor(count)));
      const window = await params.readRemoteRange(safeStart, safeCount);
      lastWindow = window;
      peak = Math.max(peak, window.length);
      return window;
    },
    tryGetResidentPcm: () => null,
    dispose() {
      lastWindow = null;
      peak = 0;
    },
  };
}

export async function openStudioAudioSourceForAsr(params: {
  readonly totalSamples: number;
  readonly sampleRateHz: number;
  readonly maybeResidentPcm?: Float32Array | null;
  readonly readRemoteRange?: (
    startSample: number,
    count: number,
  ) => Promise<Float32Array>;
}): Promise<StudioAudioSource> {
  const total = Math.max(0, Math.floor(params.totalSamples));
  if (total <= SHORT_CLIP_MAX_SAMPLES && params.maybeResidentPcm && params.maybeResidentPcm.length > 0) {
    const clipped =
      params.maybeResidentPcm.length > SHORT_CLIP_MAX_SAMPLES
        ? params.maybeResidentPcm.subarray(0, SHORT_CLIP_MAX_SAMPLES)
        : params.maybeResidentPcm;
    return createResidentShortClipSource({
      pcm: clipped,
      sampleRateHz: params.sampleRateHz,
    });
  }

  if (!params.readRemoteRange) {
    throw new Error('BOUNDED_AUDIO_SOURCE_REQUIRES_READ_RANGE_FOR_LONG_FORM');
  }

  return createWindowedBrokerAudioSource({
    totalSamples: total,
    sampleRateHz: params.sampleRateHz,
    readRemoteRange: params.readRemoteRange,
  });
}
