import { TimelineHistoryManager } from '../engine/timeline';
import type { EditTransaction } from '../contracts/v1_2';

export interface PersistedHistoryStacks {
  readonly undo: readonly EditTransaction[];
  readonly redo: readonly EditTransaction[];
}

/**
 * AC-05-003: build the FINAL history manager for a project session, then restore onto it.
 * Never restore onto a throwaway instance that is later replaced with `new TimelineHistoryManager()`.
 */
export function createFinalHistoryManagerForProject(
  persisted: PersistedHistoryStacks | null | undefined,
): TimelineHistoryManager {
  const manager = new TimelineHistoryManager();
  if (persisted && (persisted.undo.length > 0 || persisted.redo.length > 0)) {
    manager.restoreHistory(persisted.undo, persisted.redo);
  }
  return manager;
}

/**
 * Always load history for the project being opened — do not gate on the previous active id
 * (that caused stale-closure skips when deps omitted `activePersistedProjectId`).
 */
export function shouldRestoreHistoryForOpen(_previousActiveProjectId: string | null): boolean {
  return true;
}
