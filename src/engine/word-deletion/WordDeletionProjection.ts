import type { FlickRange, PersianWordToken } from '../../contracts/v1_2';
import { FLICKS_PER_SECOND } from '../../contracts/timebase.contract';
import { deterministicHexHash } from '../../ai-engine/edit-decision/EditProvenance';
import type {
  WordDeletionDecision,
  WordDeletionTimelineSegment,
  WordDeletionVirtualProjection,
} from './WordDeletionTypes';
import { getTokenSourceRange, getTokenTimelineRange } from './tokenTimebases';

function isSafeFlickRange(range: FlickRange): boolean {
  return (
    Number.isSafeInteger(range.startFlicks) &&
    Number.isSafeInteger(range.endFlicks) &&
    range.startFlicks >= 0 &&
    range.endFlicks > range.startFlicks &&
    range.endFlicks - range.startFlicks <= FLICKS_PER_SECOND * 24 * 60 * 60
  );
}

export function validateProjectionInputs(params: {
  tokens: readonly PersianWordToken[];
  decisions: readonly WordDeletionDecision[];
  projectId: string;
  sourceAssetId: string;
  sourceAudioHash: string;
  transcriptRevision: string;
}): void {
  const tokenById = new Map(params.tokens.map((token) => [token.id, token]));
  const activeByToken = new Map<string, WordDeletionDecision>();

  const byTrack = new Map<string, PersianWordToken[]>();
  for (const token of params.tokens) {
    const bucket = byTrack.get(token.trackId) ?? [];
    bucket.push(token);
    byTrack.set(token.trackId, bucket);
  }
  for (const bucket of byTrack.values()) {
    const ordered = bucket
      .filter((token) => isSafeFlickRange(getTokenTimelineRange(token)))
      .slice()
      .sort(
        (a, b) =>
          getTokenTimelineRange(a).startFlicks - getTokenTimelineRange(b).startFlicks,
      );
    for (let i = 1; i < ordered.length; i++) {
      if (
        getTokenTimelineRange(ordered[i]).startFlicks <
        getTokenTimelineRange(ordered[i - 1]).endFlicks
      ) {
        throw new Error('INVALID_RANGE');
      }
    }
  }

  for (const decision of params.decisions) {
    if (decision.projectId !== params.projectId) {
      throw new Error('CROSS_PROJECT');
    }
    if (
      decision.sourceAssetId !== params.sourceAssetId ||
      decision.sourceAudioHash !== params.sourceAudioHash
    ) {
      throw new Error('CROSS_SOURCE');
    }
    const token = tokenById.get(decision.originalTokenId);
    // SUPERSEDED decisions may outlive hard-cut token removal (soft-delete remigration).
    if (!token) {
      if (decision.state === 'SUPERSEDED') {
        if (!isSafeFlickRange(decision.sourceRange)) {
          throw new Error('INVALID_RANGE');
        }
        continue;
      }
      throw new Error('UNKNOWN_TOKEN');
    }
    const tokenSource = getTokenSourceRange(token);
    const tokenTimeline = getTokenTimelineRange(token);
    if (
      !isSafeFlickRange(decision.sourceRange) ||
      !isSafeFlickRange(tokenSource) ||
      !isSafeFlickRange(tokenTimeline)
    ) {
      throw new Error('INVALID_RANGE');
    }
    if (
      decision.sourceRange.startFlicks !== tokenSource.startFlicks ||
      decision.sourceRange.endFlicks !== tokenSource.endFlicks
    ) {
      throw new Error('INVALID_RANGE');
    }
    if (decision.transcriptRevision !== params.transcriptRevision) {
      throw new Error('STALE_REVISION');
    }
    if (decision.state === 'ACTIVE') {
      if (activeByToken.has(decision.originalTokenId)) {
        throw new Error('DUPLICATE_DECISION');
      }
      activeByToken.set(decision.originalTokenId, decision);
    }
  }
}

export function buildWordDeletionProjection(params: {
  tokens: readonly PersianWordToken[];
  decisions: readonly WordDeletionDecision[];
  projectId: string;
  sourceAssetId: string;
  sourceAudioHash: string;
  transcriptRevision: string;
  timelineRevision: number;
}): WordDeletionVirtualProjection {
  validateProjectionInputs(params);

  const activeByToken = new Map(
    params.decisions
      .filter((decision) => decision.state === 'ACTIVE')
      .map((decision) => [decision.originalTokenId, decision]),
  );
  const trackIds = Array.from(new Set(params.tokens.map((token) => token.trackId))).sort();
  const segments: WordDeletionTimelineSegment[] = [];
  const deletedTokenIds: string[] = [];

  for (const trackId of trackIds) {
    const trackTokens = params.tokens
      .filter((token) => token.trackId === trackId)
      .slice()
      .sort(
        (a, b) =>
          getTokenTimelineRange(a).startFlicks - getTokenTimelineRange(b).startFlicks ||
          a.id.localeCompare(b.id),
      );

    let effectiveCursor = 0;
    let timelineCursor = 0;
    for (const token of trackTokens) {
      const timeline = getTokenTimelineRange(token);
      const source = getTokenSourceRange(token);
      if (!isSafeFlickRange(timeline) || !isSafeFlickRange(source)) {
        throw new Error('INVALID_RANGE');
      }

      if (timeline.startFlicks > timelineCursor) {
        const start = timelineCursor;
        const end = timeline.startFlicks;
        const length = end - start;
        segments.push({
          segmentId: `${trackId}:retained:${start}:${end}`,
          trackId,
          sourceStartFlicks: start,
          sourceEndFlicks: end,
          effectiveStartFlicks: effectiveCursor,
          effectiveEndFlicks: effectiveCursor + length,
          retained: true,
          kind: 'retained',
          deletedDecisionId: null,
          originalTokenIds: [],
        });
        effectiveCursor += length;
      }

      const deletion = activeByToken.get(token.id);
      if (deletion) {
        // Soft-delete = silence on the timeline; PCM uses stable sourceRange.
        const length = timeline.endFlicks - timeline.startFlicks;
        segments.push({
          segmentId: `${trackId}:silence:${source.startFlicks}:${source.endFlicks}:${token.id}`,
          trackId,
          sourceStartFlicks: source.startFlicks,
          sourceEndFlicks: source.endFlicks,
          effectiveStartFlicks: effectiveCursor,
          effectiveEndFlicks: effectiveCursor + length,
          retained: false,
          kind: 'silence',
          deletedDecisionId: deletion.decisionId,
          originalTokenIds: [token.id],
        });
        effectiveCursor += length;
        deletedTokenIds.push(token.id);
      } else {
        const length = timeline.endFlicks - timeline.startFlicks;
        segments.push({
          segmentId: `${trackId}:retained:${source.startFlicks}:${source.endFlicks}:${token.id}`,
          trackId,
          sourceStartFlicks: source.startFlicks,
          sourceEndFlicks: source.endFlicks,
          effectiveStartFlicks: effectiveCursor,
          effectiveEndFlicks: effectiveCursor + length,
          retained: true,
          kind: 'retained',
          deletedDecisionId: null,
          originalTokenIds: [token.id],
        });
        effectiveCursor += length;
      }
      timelineCursor = Math.max(timelineCursor, timeline.endFlicks);
    }
    if (timelineCursor >= 0) {
      // The projection intentionally stops at the final token timeline range. Track duration,
      // if present, is owned by existing Track clips and must not be inferred from words.
      void timelineCursor;
    }
  }

  const canonical = {
    projectId: params.projectId,
    sourceAssetId: params.sourceAssetId,
    sourceAudioHash: params.sourceAudioHash,
    transcriptRevision: params.transcriptRevision,
    timelineRevision: params.timelineRevision,
    segments,
    deletedTokenIds: [...deletedTokenIds].sort(),
  };
  const projectionHash = deterministicHexHash(JSON.stringify(canonical));

  return Object.freeze({
    projectionRevision: params.timelineRevision,
    transcriptRevision: params.transcriptRevision,
    timelineRevision: params.timelineRevision,
    segments: Object.freeze(segments.map((segment) => Object.freeze({
      ...segment,
      originalTokenIds: Object.freeze([...segment.originalTokenIds]),
    }))),
    deletedTokenIds: Object.freeze([...deletedTokenIds].sort()),
    projectionHash,
  });
}
