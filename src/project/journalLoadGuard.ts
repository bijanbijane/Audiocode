export interface DurableJournalEntryLike {
  readonly projectId: string;
  readonly previousRevision: number;
  readonly newRevision: number;
}

export interface JournalApplyResult {
  readonly applied: boolean;
  readonly reason?: 'STALE_SEQUENCE' | 'STALE_PROJECT' | 'INVALID_CHAIN' | 'OK';
  readonly revision?: number;
}

/**
 * AC-05-004: apply journal revisions only when the open request is still current.
 */
export function applyJournalIfCurrent(params: {
  readonly requestSequence: number;
  readonly currentSequence: number;
  readonly expectedProjectId: string;
  readonly activeProjectId: string | null;
  readonly journalEntries: readonly DurableJournalEntryLike[];
  readonly baseEditRevision: number;
}): JournalApplyResult {
  if (params.requestSequence !== params.currentSequence) {
    return { applied: false, reason: 'STALE_SEQUENCE' };
  }
  if (params.activeProjectId !== params.expectedProjectId) {
    return { applied: false, reason: 'STALE_PROJECT' };
  }

  let expectedRevision = 0;
  for (const entry of params.journalEntries) {
    if (
      entry.projectId !== params.expectedProjectId ||
      entry.previousRevision !== expectedRevision ||
      entry.newRevision !== expectedRevision + 1
    ) {
      return { applied: false, reason: 'INVALID_CHAIN' };
    }
    expectedRevision = entry.newRevision;
  }

  return {
    applied: true,
    reason: 'OK',
    revision: Math.max(params.baseEditRevision, expectedRevision),
  };
}
