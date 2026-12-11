/**
 * Build ephemeral playback/render views that reflect ACTIVE soft-delete decisions
 * without mutating the persisted clip EDL or source PCM.
 *
 * Soft-deleted word ranges become silence so:
 * - Timeline duration / playhead / transcript sync stay on source time
 * - Playback and final render hear silence for marked-deleted words
 * - Explicit Ripple Cut remains the path that shortens the timeline
 */
import type { Track } from '../../contracts/v1_2';
import { applySyncSafeCut, cloneTracks } from '../timeline';
import { flicksToSamples } from '../timebase';
import type { WordDeletionDecision } from './WordDeletionTypes';

export function listActiveSoftDeleteDecisions(
  decisions: readonly WordDeletionDecision[],
): readonly WordDeletionDecision[] {
  return decisions.filter((decision) => decision.state === 'ACTIVE');
}

export function softDeletePlaybackNeedsRewrite(
  decisions: readonly WordDeletionDecision[],
): boolean {
  return listActiveSoftDeleteDecisions(decisions).length > 0;
}

export function buildSoftDeletePlaybackTracks(params: {
  readonly tracks: readonly Track[];
  readonly decisions: readonly WordDeletionDecision[];
}): Track[] {
  const active = listActiveSoftDeleteDecisions(params.decisions);
  if (active.length === 0) {
    return cloneTracks(params.tracks as Track[]);
  }

  // Later-first keeps source flick coordinates stable if a future mode shifts time.
  const ordered = [...active].sort(
    (a, b) => b.sourceRange.startFlicks - a.sourceRange.startFlicks,
  );

  let next = cloneTracks(params.tracks as Track[]);
  for (const decision of ordered) {
    next = applySyncSafeCut(
      next,
      decision.trackId,
      decision.sourceRange,
      'in-place-room-tone-suppression',
      'track',
    );
  }
  return next;
}

/**
 * Returns a NEW PCM buffer with ACTIVE soft-delete ranges zeroed.
 * The input buffer is never mutated (source immutability).
 */
export function applySoftDeleteSilenceToPcm(params: {
  readonly pcm: Float32Array;
  readonly sampleRate: number;
  readonly decisions: readonly WordDeletionDecision[];
}): Float32Array {
  const active = listActiveSoftDeleteDecisions(params.decisions);
  if (active.length === 0 || params.pcm.length === 0) {
    return params.pcm;
  }
  if (!Number.isFinite(params.sampleRate) || params.sampleRate <= 0) {
    return params.pcm;
  }

  const out = new Float32Array(params.pcm);
  for (const decision of active) {
    const start = Math.max(
      0,
      Math.min(out.length, flicksToSamples(decision.sourceRange.startFlicks, params.sampleRate)),
    );
    const end = Math.max(
      start,
      Math.min(out.length, flicksToSamples(decision.sourceRange.endFlicks, params.sampleRate)),
    );
    if (end > start) {
      out.fill(0, start, end);
    }
  }
  return out;
}
