/**
 * AC-02-005 — Studio audio materialization honesty.
 *
 * Bounded paths (ASR range reads, HAMTA CTC-without-PCM, windowed VAD) must not
 * require a resident full-track Float32Array. Playback/UI may still cache PCM
 * for interactive scrubbing; that cache is optional and declared here.
 */

export const STUDIO_AUDIO_MATERIALIZATION_POLICY = {
  findingId: 'AC-02-005',
  status: 'CLOSED_WITH_LIMIT' as const,
  asrRangeStreamingRequired: true,
  hamtaCtcWithoutFullPcmSupported: true,
  hamtaVadWindowReaderSupported: true,
  /** Interactive waveform/playback may keep a project-session PCM cache. */
  uiPlaybackMayCacheFullPcm: true,
  rationale:
    'Engine paths (Browser ASR readSourceRange, HAMTA empty-PCM+sampleCount/window reader) are bounded; Studio UI playback cache remains an optional session convenience, not required for ASR→HAMTA.',
};

export interface MaterializationProbe {
  readonly fullTrackFloat32Allocations: number;
  readonly maxResidentSamplesObserved: number;
}

/** Synthetic anti-materialization harness — never allocates a 30/60/120 min buffer. */
export function runAntiMaterializationProbe(params: {
  readonly totalSamples: number;
  readonly readWindow: (start: number, count: number) => Float32Array;
  readonly windowSamples: number;
}): MaterializationProbe {
  const windowSamples = Math.max(1, Math.floor(params.windowSamples));
  let fullTrackFloat32Allocations = 0;
  let maxResidentSamplesObserved = 0;
  let cursor = 0;
  while (cursor < params.totalSamples) {
    const count = Math.min(windowSamples, params.totalSamples - cursor);
    const slice = params.readWindow(cursor, count);
    if (slice.length === params.totalSamples && params.totalSamples > windowSamples) {
      fullTrackFloat32Allocations += 1;
    }
    maxResidentSamplesObserved = Math.max(maxResidentSamplesObserved, slice.length);
    cursor += count;
  }
  return { fullTrackFloat32Allocations, maxResidentSamplesObserved };
}
