/**
 * Build ephemeral playback/render views that reflect ACTIVE soft-delete decisions
 * without mutating the persisted clip EDL or source PCM.
 *
 * Soft-deleted word ranges become silence so:
 * - Timeline duration / playhead / transcript sync stay on source time
 * - Playback and final render hear silence for marked-deleted words
 * - Explicit Ripple Cut remains the path that shortens the timeline
 */
import type { PersianWordToken, Track } from '../../contracts/v1_2';
import { applySyncSafeCut, cloneTracks } from '../timeline';
import { flicksToSamples } from '../timebase';
import type { WordDeletionDecision } from './WordDeletionTypes';
import { getTokenTimelineRange } from './tokenTimebases';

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
  /** Current tokens — timeline ranges drive EDL silence after ripple cuts. */
  readonly tokens?: readonly PersianWordToken[];
}): Track[] {
  const active = listActiveSoftDeleteDecisions(params.decisions);
  if (active.length === 0) {
    return cloneTracks(params.tracks as Track[]);
  }

  const tokensProvided = params.tokens !== undefined;
  const tokenById = new Map((params.tokens ?? []).map((token) => [token.id, token]));

  // When tokens are supplied, only live-token decisions rewrite EDL (never misuse
  // sourceRange as timeline for orphans). Without tokens, fall back to sourceRange.
  const actionable = tokensProvided
    ? active.filter((decision) => tokenById.has(decision.originalTokenId))
    : active;
  if (actionable.length === 0) {
    return cloneTracks(params.tracks as Track[]);
  }

  // Later-first keeps EDL cuts stable when multiple deletes apply.
  const ordered = [...actionable].sort((a, b) => {
    const aTok = tokenById.get(a.originalTokenId);
    const bTok = tokenById.get(b.originalTokenId);
    const aStart = aTok ? getTokenTimelineRange(aTok).startFlicks : a.sourceRange.startFlicks;
    const bStart = bTok ? getTokenTimelineRange(bTok).startFlicks : b.sourceRange.startFlicks;
    return bStart - aStart;
  });

  let next = cloneTracks(params.tracks as Track[]);
  for (const decision of ordered) {
    const token = tokenById.get(decision.originalTokenId);
    const cutRange = token ? getTokenTimelineRange(token) : decision.sourceRange;
    next = applySyncSafeCut(
      next,
      decision.trackId,
      cutRange,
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
  /** When provided, only ACTIVE decisions whose tokens still exist are silenced. */
  readonly tokens?: readonly PersianWordToken[];
}): Float32Array {
  let active = listActiveSoftDeleteDecisions(params.decisions);
  if (params.tokens) {
    const tokenIds = new Set(params.tokens.map((token) => token.id));
    active = active.filter((decision) => tokenIds.has(decision.originalTokenId));
  }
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
