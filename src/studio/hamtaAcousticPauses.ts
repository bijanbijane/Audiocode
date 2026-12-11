/**
 * Studio-facing acoustic pause markers derived from independent VAD analysis.
 * Not fabricated from punctuation or text spacing.
 */

import {
  analyzeIndependentPauses,
  detectAcousticSpeechRegions,
  type IndependentPauseRegion,
} from '../hamta/HamtaAlignmentEngine';

export type StudioAcousticPauseMarker = {
  readonly id: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly durationMs: number;
  readonly kind: IndependentPauseRegion['kind'];
  readonly trackId: string;
};

export function deriveStudioAcousticPauses(params: {
  readonly pcm: Float32Array;
  readonly sampleRateHz: number;
  readonly trackId: string;
}): StudioAcousticPauseMarker[] {
  const { pcm, sampleRateHz, trackId } = params;
  if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0 || pcm.length === 0) {
    return [];
  }
  const regions = detectAcousticSpeechRegions(pcm, sampleRateHz);
  const pauses = analyzeIndependentPauses({
    speechRegions: regions,
    sampleCount: pcm.length,
    sampleRateHz,
  });
  return pauses
    .filter((pause) => pause.kind !== 'INTER_WORD_TRANSITION')
    .map((pause) => ({
      id: `hamta-pause-${trackId}-${pause.pauseIndex}`,
      startSec: pause.startSec,
      endSec: pause.endSec,
      durationMs: pause.durationMs,
      kind: pause.kind,
      trackId,
    }));
}
