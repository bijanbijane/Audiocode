import type { EditTransaction } from '../contracts/v1_2';

export interface DurableProjectHistoryRecord {
  readonly schemaVersion: '1.0.0';
  readonly projectId: string;
  readonly revision: number;
  readonly undo: readonly EditTransaction[];
  readonly redo: readonly EditTransaction[];
  readonly updatedAtMs: number;
}

export function validateDurableProjectHistory(
  value: unknown,
  projectId: string,
): value is DurableProjectHistoryRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<DurableProjectHistoryRecord>;
  return (
    record.schemaVersion === '1.0.0' &&
    record.projectId === projectId &&
    Number.isSafeInteger(record.revision) &&
    (record.revision as number) >= 0 &&
    Array.isArray(record.undo) &&
    Array.isArray(record.redo) &&
    typeof record.updatedAtMs === 'number' &&
    Number.isFinite(record.updatedAtMs)
  );
}
