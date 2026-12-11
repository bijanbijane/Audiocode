import type { PersianWordToken } from '../../contracts/v1_2';
import type { WordDeletionDecision } from './WordDeletionTypes';
import { getTokenSourceRange } from './tokenTimebases';

export interface SoftDeleteDecisionRemigrationResult {
  readonly decisions: readonly WordDeletionDecision[];
  /** ACTIVE soft-deletes dropped because their tokens were removed by a hard cut. */
  readonly droppedActiveTokenIds: readonly string[];
  readonly changed: boolean;
}

/**
 * After ripple/room-tone token projection, drop ACTIVE soft-delete decisions whose
 * tokens no longer exist. Survivors keep stable sourceRange (dual timebases).
 *
 * Orphan ACTIVE decisions must not drive playback EDL (would misuse sourceRange as
 * timeline) or fail projection validation (UNKNOWN_TOKEN).
 */
export function remigrateSoftDeleteDecisionsAfterCut(params: {
  readonly decisions: readonly WordDeletionDecision[];
  readonly afterTokens: readonly PersianWordToken[];
  readonly nowMs?: number;
}): SoftDeleteDecisionRemigrationResult {
  if (params.decisions.length === 0) {
    return {
      decisions: params.decisions,
      droppedActiveTokenIds: [],
      changed: false,
    };
  }

  const tokenIds = new Set(params.afterTokens.map((token) => token.id));
  const droppedActiveTokenIds: string[] = [];
  const next: WordDeletionDecision[] = [];

  for (const decision of params.decisions) {
    if (decision.state === 'ACTIVE' && !tokenIds.has(decision.originalTokenId)) {
      droppedActiveTokenIds.push(decision.originalTokenId);
      next.push(
        Object.freeze({
          ...decision,
          state: 'SUPERSEDED',
          supersededByDecisionId: `cut_orphan_${decision.decisionId}`,
          decisionRevision: decision.decisionRevision + 1,
          quality: Object.freeze({
            ...decision.quality,
            warnings: Object.freeze([
              ...decision.quality.warnings,
              'SUPERSEDED_BY_HARD_CUT_TOKEN_REMOVED',
            ]),
            assessedAtMs: params.nowMs ?? decision.quality.assessedAtMs,
          }),
        }),
      );
      continue;
    }
    next.push(decision);
  }

  const changed = droppedActiveTokenIds.length > 0;
  return {
    decisions: changed ? Object.freeze(next) : params.decisions,
    droppedActiveTokenIds: Object.freeze(droppedActiveTokenIds),
    changed,
  };
}

export function cloneWordDeletionDecisions(
  decisions: readonly WordDeletionDecision[],
): WordDeletionDecision[] {
  return decisions.map((decision) =>
    Object.freeze({
      ...decision,
      sourceRange: Object.freeze({ ...decision.sourceRange }),
      quality: Object.freeze({
        ...decision.quality,
        evidenceReferences: Object.freeze([...decision.quality.evidenceReferences]),
        warnings: Object.freeze([...decision.quality.warnings]),
      }),
    }),
  );
}

/**
 * After PCM ops that rewrite token sourceRange (e.g. WSOLA), rebase ACTIVE
 * soft-delete decisions onto the live token sourceRange so projection stays valid.
 */
export function rebaseSoftDeleteDecisionsToTokenSources(params: {
  readonly decisions: readonly WordDeletionDecision[];
  readonly tokens: readonly PersianWordToken[];
}): SoftDeleteDecisionRemigrationResult {
  if (params.decisions.length === 0) {
    return {
      decisions: params.decisions,
      droppedActiveTokenIds: [],
      changed: false,
    };
  }
  const tokenById = new Map(params.tokens.map((token) => [token.id, token]));
  let changed = false;
  const next: WordDeletionDecision[] = [];
  for (const decision of params.decisions) {
    if (decision.state !== 'ACTIVE') {
      next.push(decision);
      continue;
    }
    const token = tokenById.get(decision.originalTokenId);
    if (!token) {
      next.push(decision);
      continue;
    }
    const source = getTokenSourceRange(token);
    if (
      source.startFlicks === decision.sourceRange.startFlicks &&
      source.endFlicks === decision.sourceRange.endFlicks
    ) {
      next.push(decision);
      continue;
    }
    changed = true;
    next.push(
      Object.freeze({
        ...decision,
        sourceRange: Object.freeze({ ...source }),
        decisionRevision: decision.decisionRevision + 1,
      }),
    );
  }
  return {
    decisions: changed ? Object.freeze(next) : params.decisions,
    droppedActiveTokenIds: Object.freeze([]),
    changed,
  };
}
