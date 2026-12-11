import type { FlickRange, PersianWordToken } from '../../contracts/v1_2';
import { FLICKS_PER_SECOND } from '../../contracts/timebase.contract';
import { deterministicHexHash } from '../../ai-engine/edit-decision/EditProvenance';
import type {
  WordDeletionDecision,
  WordDeletionTimelineSegment,
  WordDeletionVirtualProjection,
} from './WordDeletionTypes';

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
      .filter((token) => isSafeFlickRange(token.range))
      .slice()
      .sort((a, b) => a.range.startFlicks - b.range.startFlicks);
    for (let i = 1; i < ordered.length; i++) {
      if (ordered[i].range.startFlicks < ordered[i - 1].range.endFlicks) {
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
    if (!token) throw new Error('UNKNOWN_TOKEN');
    if (!isSafeFlickRange(decision.sourceRange) || !isSafeFlickRange(token.range)) {
      throw new Error('INVALID_RANGE');
    }
    if (
      decision.sourceRange.startFlicks !== token.range.startFlicks ||
      decision.sourceRange.endFlicks !== token.range.endFlicks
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
      .sort((a, b) => a.range.startFlicks - b.range.startFlicks || a.id.localeCompare(b.id));

    let effectiveCursor = 0;
    let sourceCursor = 0;
    for (const token of trackTokens) {
      if (!isSafeFlickRange(token.range)) throw new Error('INVALID_RANGE');

      if (token.range.startFlicks > sourceCursor) {
        const start = sourceCursor;
        const end = token.range.startFlicks;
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
        // Soft-delete = silence: keep effective duration so playhead/transcript stay on source time.
        const length = token.range.endFlicks - token.range.startFlicks;
        segments.push({
          segmentId: `${trackId}:silence:${token.range.startFlicks}:${token.range.endFlicks}:${token.id}`,
          trackId,
          sourceStartFlicks: token.range.startFlicks,
          sourceEndFlicks: token.range.endFlicks,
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
        const length = token.range.endFlicks - token.range.startFlicks;
        segments.push({
          segmentId: `${trackId}:retained:${token.range.startFlicks}:${token.range.endFlicks}:${token.id}`,
          trackId,
          sourceStartFlicks: token.range.startFlicks,
          sourceEndFlicks: token.range.endFlicks,
          effectiveStartFlicks: effectiveCursor,
          effectiveEndFlicks: effectiveCursor + length,
          retained: true,
          kind: 'retained',
          deletedDecisionId: null,
          originalTokenIds: [token.id],
        });
        effectiveCursor += length;
      }
      sourceCursor = Math.max(sourceCursor, token.range.endFlicks);
    }
    if (sourceCursor >= 0) {
      // The projection intentionally stops at the final token range. Track duration,
      // if present, is owned by existing Track clips and must not be inferred from words.
      void sourceCursor;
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
