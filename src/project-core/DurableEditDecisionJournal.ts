import { deterministicHexHash } from '../ai-engine/edit-decision/EditProvenance';

export const DURABLE_EDIT_JOURNAL_SCHEMA_VERSION = '1.0.0' as const;

export type DurableEditOperationType =
  | 'PROJECT_CREATE'
  | 'PROJECT_UPDATE'
  | 'SOURCE_IMPORT'
  | 'SOURCE_REPLACE'
  | 'PROJECT_RENAME'
  | 'PROJECT_DUPLICATE'
  | 'PROJECT_DELETE'
  | 'WORD_DELETE'
  | 'WORD_RESTORE'
  | 'BATCH_DELETE'
  | 'BATCH_RESTORE'
  | 'UNDO'
  | 'REDO'
  | 'TIMELINE_EDIT'
  | 'SNAPSHOT_CREATED'
  | 'RECOVERY_CHECKPOINT';

export interface DurableEditJournalEntry {
  readonly schemaVersion: typeof DURABLE_EDIT_JOURNAL_SCHEMA_VERSION;
  readonly transactionId: string;
  readonly projectId: string;
  readonly sourceAssetId: string;
  readonly sourceAudioHash: string;
  readonly operationType: DurableEditOperationType;
  readonly decisionId: string | null;
  readonly tokenIds: readonly string[];
  readonly previousRevision: number;
  readonly newRevision: number;
  readonly snapshotId: string | null;
  readonly snapshotDigest: string | null;
  readonly payloadDigest: string;
  readonly createdAtMs: number;
  readonly provenance: 'USER' | 'RECOVERY' | 'SYSTEM';
  readonly validationStatus: 'VALID';
  readonly commitId?: string;
  readonly projectSequence?: number;
  readonly operationState?: 'PENDING' | 'COMMITTED' | 'FAILED' | 'RECOVERY_REQUIRED';
  readonly parentOperationId?: string | null;
  readonly completedAtMs?: number | null;
  readonly integrityDigest?: string;
}

export type DurableJournalCommitResult =
  | { readonly ok: true; readonly entry: DurableEditJournalEntry; readonly duplicate: boolean }
  | {
      readonly ok: false;
      readonly code:
        | 'STALE_REVISION'
        | 'DUPLICATE_TRANSACTION'
        | 'CROSS_PROJECT'
        | 'CROSS_SOURCE'
        | 'INVALID_RECORD'
        | 'STORAGE_FAILED';
      readonly message: string;
    };

export interface DurableEditCheckpoint {
  readonly schemaVersion: typeof DURABLE_EDIT_JOURNAL_SCHEMA_VERSION;
  readonly checkpointId: string;
  readonly projectId: string;
  readonly sourceAssetId: string;
  readonly sourceAudioHash: string;
  readonly revision: number;
  readonly lastTransactionId: string | null;
  readonly snapshotId: string | null;
  readonly snapshotDigest: string | null;
  readonly createdAtMs: number;
  readonly integrityDigest: string;
  readonly checkpointSchemaVersion?: '1.0.0';
  readonly coveredJournalSequence?: number;
  readonly correspondingCommitId?: string;
  readonly parentCheckpointId?: string | null;
  readonly lifecycleState?: 'PENDING' | 'VALID' | 'FAILED';
  readonly snapshot?: Readonly<Record<string, unknown>>;
}

export function validateDurableJournalEntry(value: unknown): value is DurableEditJournalEntry {
  if (!value || typeof value !== 'object') return false;
  const e = value as Partial<DurableEditJournalEntry>;
  return (
    e.schemaVersion === DURABLE_EDIT_JOURNAL_SCHEMA_VERSION &&
    typeof e.transactionId === 'string' &&
    e.transactionId.length > 0 &&
    typeof e.projectId === 'string' &&
    e.projectId.length > 0 &&
    typeof e.sourceAssetId === 'string' &&
    e.sourceAssetId.length > 0 &&
    typeof e.sourceAudioHash === 'string' &&
    e.sourceAudioHash.length > 0 &&
    typeof e.operationType === 'string' &&
    Number.isSafeInteger(e.previousRevision) &&
    Number.isSafeInteger(e.newRevision) &&
    (e.newRevision as number) === (e.previousRevision as number) + 1 &&
    typeof e.payloadDigest === 'string' &&
    /^[a-f0-9]{64}$/.test(e.payloadDigest) &&
    typeof e.createdAtMs === 'number' &&
    Number.isFinite(e.createdAtMs) &&
    e.validationStatus === 'VALID' &&
    (e.commitId === undefined || (typeof e.commitId === 'string' && e.commitId.length > 0)) &&
    (e.projectSequence === undefined ||
      (Number.isSafeInteger(e.projectSequence) && (e.projectSequence as number) >= 1)) &&
    (e.operationState === undefined ||
      ['PENDING', 'COMMITTED', 'FAILED', 'RECOVERY_REQUIRED'].includes(e.operationState)) &&
    (e.integrityDigest === undefined ||
      /^[a-f0-9]{64}$/.test(e.integrityDigest))
  );
}

export function validateDurableJournalSequence(entries: readonly DurableEditJournalEntry[]): {
  valid: boolean;
  missingSequences: readonly number[];
  duplicateSequences: readonly number[];
  missingRevisionReferences: readonly string[];
} {
  const sequenced = entries
    .filter((entry) => Number.isSafeInteger(entry.projectSequence))
    .sort((a, b) => (a.projectSequence as number) - (b.projectSequence as number));
  const seenSequences = new Map<number, number>();
  const duplicateSequences: number[] = [];
  for (const entry of sequenced) {
    const sequence = entry.projectSequence as number;
    const count = (seenSequences.get(sequence) ?? 0) + 1;
    seenSequences.set(sequence, count);
    if (count === 2) duplicateSequences.push(sequence);
  }

  const missingSequences: number[] = [];
  if (sequenced.length > 0) {
    const min = sequenced[0].projectSequence as number;
    const max = sequenced[sequenced.length - 1].projectSequence as number;
    for (let sequence = min; sequence <= max; sequence++) {
      if (!seenSequences.has(sequence)) missingSequences.push(sequence);
    }
  }

  const missingRevisionReferences: string[] = [];
  for (const entry of entries) {
    if (!validateDurableJournalEntry(entry)) {
      missingRevisionReferences.push(
        typeof (entry as Partial<DurableEditJournalEntry>).transactionId === 'string'
          ? (entry as Partial<DurableEditJournalEntry>).transactionId as string
          : '<unknown>',
      );
      continue;
    }
    if (entry.projectSequence !== undefined && entry.projectSequence !== entry.newRevision) {
      missingRevisionReferences.push(entry.transactionId);
    }
  }
  return {
    valid:
      duplicateSequences.length === 0 &&
      missingSequences.length === 0 &&
      missingRevisionReferences.length === 0,
    missingSequences,
    duplicateSequences,
    missingRevisionReferences,
  };
}

export function buildDurableJournalIntegrityDigest(
  entry: DurableEditJournalEntry,
): string {
  const fields = {
    schemaVersion: entry.schemaVersion,
    transactionId: entry.transactionId,
    commitId: entry.commitId ?? entry.transactionId,
    projectId: entry.projectId,
    sourceAssetId: entry.sourceAssetId,
    sourceAudioHash: entry.sourceAudioHash,
    operationType: entry.operationType,
    operationState: entry.operationState ?? 'COMMITTED',
    projectSequence: entry.projectSequence ?? entry.newRevision,
    previousRevision: entry.previousRevision,
    newRevision: entry.newRevision,
    payloadDigest: entry.payloadDigest,
  };
  return deterministicHexHash(JSON.stringify(fields));
}

export class DurableEditDecisionJournal {
  private readonly entries = new Map<string, DurableEditJournalEntry>();
  private readonly checkpoints = new Map<string, DurableEditCheckpoint>();
  private readonly projectRevision = new Map<string, number>();

  public getRevision(projectId: string): number {
    return this.projectRevision.get(projectId) ?? 0;
  }

  public append(params: {
    readonly transactionId: string;
    readonly projectId: string;
    readonly sourceAssetId: string;
    readonly sourceAudioHash: string;
    readonly operationType: DurableEditOperationType;
    readonly decisionId?: string;
    readonly tokenIds?: readonly string[];
    readonly expectedRevision: number;
    readonly snapshotId?: string;
    readonly snapshotDigest?: string;
    readonly payload: unknown;
    readonly nowMs?: number;
    readonly provenance?: 'USER' | 'RECOVERY' | 'SYSTEM';
  }): DurableJournalCommitResult {
    const existing = this.entries.get(params.transactionId);
    if (existing) {
      if (
        existing.projectId !== params.projectId ||
        existing.sourceAssetId !== params.sourceAssetId ||
        existing.sourceAudioHash !== params.sourceAudioHash
      ) {
        return {
          ok: false,
          code: 'DUPLICATE_TRANSACTION',
          message: 'Transaction identifier was reused for a different operation.',
        };
      }
      return { ok: true, entry: existing, duplicate: true };
    }

    const current = this.projectRevision.get(params.projectId) ?? 0;
    if (params.expectedRevision !== current) {
      return {
        ok: false,
        code: 'STALE_REVISION',
        message: 'The edit revision is stale.',
      };
    }

    const payloadJson = JSON.stringify({
      operationType: params.operationType,
      decisionId: params.decisionId ?? null,
      tokenIds: [...(params.tokenIds ?? [])].sort(),
      payload: params.payload ?? null,
    });
    const entry: DurableEditJournalEntry = Object.freeze({
      schemaVersion: DURABLE_EDIT_JOURNAL_SCHEMA_VERSION,
      transactionId: params.transactionId,
      projectId: params.projectId,
      sourceAssetId: params.sourceAssetId,
      sourceAudioHash: params.sourceAudioHash,
      operationType: params.operationType,
      decisionId: params.decisionId ?? null,
      tokenIds: Object.freeze([...(params.tokenIds ?? [])].sort()),
      previousRevision: current,
      newRevision: current + 1,
      snapshotId: params.snapshotId ?? null,
      snapshotDigest: params.snapshotDigest ?? null,
      payloadDigest: deterministicHexHash(payloadJson),
      createdAtMs: params.nowMs ?? Date.now(),
      provenance: params.provenance ?? 'USER',
      validationStatus: 'VALID',
    });
    this.entries.set(entry.transactionId, entry);
    this.projectRevision.set(params.projectId, entry.newRevision);
    return { ok: true, entry, duplicate: false };
  }

  public replay(projectId: string): DurableEditJournalEntry[] {
    const ordered = [...this.entries.values()]
      .filter((entry) => entry.projectId === projectId)
      .sort((a, b) => a.newRevision - b.newRevision);
    let expected = 0;
    for (const entry of ordered) {
      if (
        entry.previousRevision !== expected ||
        entry.newRevision !== expected + 1 ||
        !validateDurableJournalEntry(entry)
      ) {
        throw new Error('CORRUPT_JOURNAL_SEQUENCE');
      }
      expected = entry.newRevision;
    }
    return ordered;
  }

  public createCheckpoint(params: {
    readonly checkpointId: string;
    readonly projectId: string;
    readonly sourceAssetId: string;
    readonly sourceAudioHash: string;
    readonly snapshotId?: string;
    readonly snapshotDigest?: string;
    readonly nowMs?: number;
  }): DurableEditCheckpoint {
    const revision = this.projectRevision.get(params.projectId) ?? 0;
    const latest = [...this.entries.values()]
      .filter((entry) => entry.projectId === params.projectId)
      .sort((a, b) => b.newRevision - a.newRevision)[0];
    const base = {
      schemaVersion: DURABLE_EDIT_JOURNAL_SCHEMA_VERSION,
      checkpointId: params.checkpointId,
      projectId: params.projectId,
      sourceAssetId: params.sourceAssetId,
      sourceAudioHash: params.sourceAudioHash,
      revision,
      lastTransactionId: latest?.transactionId ?? null,
      snapshotId: params.snapshotId ?? null,
      snapshotDigest: params.snapshotDigest ?? null,
      createdAtMs: params.nowMs ?? Date.now(),
    };
    const checkpoint: DurableEditCheckpoint = Object.freeze({
      ...base,
      integrityDigest: deterministicHexHash(
        JSON.stringify(
          Object.keys(base)
            .sort()
            .reduce<Record<string, unknown>>((out, key) => {
              out[key] = (base as Record<string, unknown>)[key];
              return out;
            }, {}),
        ),
      ),
    });
    this.checkpoints.set(params.projectId, checkpoint);
    return checkpoint;
  }

  public getLatestCheckpoint(projectId: string): DurableEditCheckpoint | null {
    return this.checkpoints.get(projectId) ?? null;
  }
}
