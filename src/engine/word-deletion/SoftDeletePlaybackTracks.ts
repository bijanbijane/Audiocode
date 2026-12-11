/**
 * Build ephemeral playback tracks that reflect ACTIVE soft-delete decisions
 * without mutating the persisted clip EDL or PCM.
 *
 * Soft-deleted word ranges are replaced with in-place room-tone fills so:
 * - Timeline duration / playhead / transcript sync stay on source time
 * - Playback/render hears silence for marked-deleted words
 * - Explicit Ripple Cut remains the path that shortens the timeline
 */
import type { Track } from '../../contracts/v1_2';
import { applySyncSafeCut, cloneTracks } from '../timeline';
import type { WordDeletionDecision } from './WordDeletionTypes';

export function buildSoftDeletePlaybackTracks(params: {
  readonly tracks: readonly Track[];
  readonly decisions: readonly WordDeletionDecision[];
}): Track[] {
  const active = params.decisions.filter((decision) => decision.state === 'ACTIVE');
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

export function softDeletePlaybackNeedsRewrite(
  decisions: readonly WordDeletionDecision[],
): boolean {
  return decisions.some((decision) => decision.state === 'ACTIVE');
}
