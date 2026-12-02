import type {
  DurableEditCheckpoint,
  DurableEditJournalEntry,
} from '../project-core/DurableEditDecisionJournal';
import type { PersistedProjectRecord } from './projectLibraryLogic';
import { isPersistedProjectRecordValid } from './projectLibraryLogic';

export type ProjectCheckpointLifecycleState = 'PENDING' | 'VALID' | 'FAILED';

export interface ProjectCheckpointRecord extends DurableEditCheckpoint {
  readonly checkpointSchemaVersion: '1.0.0';
  readonly coveredJournalSequence: number;
  readonly correspondingCommitId: string;
  readonly parentCheckpointId: string | null;
  readonly lifecycleState: ProjectCheckpointLifecycleState;
  readonly snapshot: Readonly<Record<string, unknown>>;
}

export type ProjectCheckpointFailureCode =
  | 'INVALID_PROJECT_STATE'
  | 'PENDING_COMMIT'
  | 'RECOVERY_REQUIRED'
  | 'SNAPSHOT_INVALID'
  | 'DIGEST_MISMATCH'
  | 'UNKNOWN_SCHEMA'
  | 'MISSING_ASSET'
  | 'JOURNAL_GAP'
  | 'UNSUPPORTED_MUTATION'
  | 'INTEGRITY_FAILURE'
  | 'NO_VALID_CHECKPOINT';

export class ProjectCheckpointError extends Error {
  readonly code: ProjectCheckpointFailureCode;
  constructor(code: ProjectCheckpointFailureCode, message: string) {
    super(message);
    this.name = 'ProjectCheckpointError';
    this.code = code;
  }
}

export interface ProjectCheckpointCandidate {
  readonly checkpoint: ProjectCheckpointRecord;
  readonly project: PersistedProjectRecord;
  readonly appliedJournalEntries: readonly DurableEditJournalEntry[];
}

export interface ProjectCheckpointSelectionResult {
  readonly checkpoint: ProjectCheckpointRecord | null;
  readonly rejected: readonly { checkpointId: string; code: ProjectCheckpointFailureCode; message: string }[];
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((out, key) => {
        const next = (value as Record<string, unknown>)[key];
        if (next !== undefined) out[key] = canonicalize(next);
        return out;
      }, {});
  }
  return value;
}

export async function sha256CanonicalJson(value: unknown): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new ProjectCheckpointError(
      'INTEGRITY_FAILURE',
      'SHA-256 checkpoint integrity verification is unavailable.',
    );
  }
  const json = JSON.stringify(canonicalize(value));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export function isSupportedCheckpointMutation(entry: DurableEditJournalEntry): boolean {
  return (
    entry.operationType === 'PROJECT_CREATE' ||
    entry.operationType === 'SNAPSHOT_CREATED'
  );
}

export async function buildProjectCheckpoint(params: {
  readonly project: PersistedProjectRecord;
  readonly journalEntries: readonly DurableEditJournalEntry[];
  readonly pendingOperations: readonly { readonly state: string }[];
  readonly checkpointId: string;
  readonly parentCheckpointId?: string | null;
  readonly nowMs?: number;
  readonly sourceAssetId: string;
  readonly sourceAudioHash: string;
}): Promise<ProjectCheckpointRecord> {
  if (!params.project || typeof params.project.id !== 'string') {
    throw new ProjectCheckpointError('INVALID_PROJECT_STATE', 'Invalid project checkpoint source.');
  }
  if (params.pendingOperations.some((operation) =>
    operation.state !== 'COMMITTED',
  )) {
    throw new ProjectCheckpointError(
      'PENDING_COMMIT',
      'Cannot checkpoint while a commit is pending or recovery-required.',
    );
  }
  const coveredJournalSequence = params.project.latestJournalSequence ??
    params.project.editRevision ??
    0;
  const correspondingCommitId =
    params.project.latestEditTransactionId ??
    `tx_create_${params.project.id}`;
  const snapshot = structuredClone(params.project) as unknown as Record<string, unknown>;
  const snapshotDigest = await sha256CanonicalJson(snapshot);
  const base: ProjectCheckpointRecord = {
    schemaVersion: '1.0.0',
    checkpointSchemaVersion: '1.0.0',
    checkpointId: params.checkpointId,
    projectId: params.project.id,
    sourceAssetId: params.sourceAssetId,
    sourceAudioHash: params.sourceAudioHash,
    revision: params.project.editRevision ?? coveredJournalSequence,
    lastTransactionId: correspondingCommitId,
    snapshotId: params.checkpointId,
    snapshotDigest,
    integrityDigest: snapshotDigest,
    createdAtMs: params.nowMs ?? Date.now(),
    coveredJournalSequence,
    correspondingCommitId,
    parentCheckpointId: params.parentCheckpointId ?? null,
    lifecycleState: 'PENDING',
    snapshot,
  };
  return Object.freeze(base);
}

export async function verifyProjectCheckpoint(
  checkpoint: ProjectCheckpointRecord,
): Promise<ProjectCheckpointRecord> {
  if (
    checkpoint.checkpointSchemaVersion !== '1.0.0' ||
    checkpoint.lifecycleState === undefined ||
    checkpoint.lifecycleState !== 'VALID'
  ) {
    throw new ProjectCheckpointError(
      'UNKNOWN_SCHEMA',
      'Checkpoint format or lifecycle state is unsupported.',
    );
  }
  if (
    typeof checkpoint.projectId !== 'string' ||
    !checkpoint.projectId ||
    !checkpoint.snapshot ||
    typeof checkpoint.snapshot !== 'object'
  ) {
    throw new ProjectCheckpointError('SNAPSHOT_INVALID', 'Checkpoint metadata is malformed.');
  }
  const snapshot = checkpoint.snapshot as unknown as PersistedProjectRecord;
  if (
    snapshot.id !== checkpoint.projectId ||
    snapshot.editRevision !== undefined &&
      snapshot.editRevision !== checkpoint.revision
  ) {
    throw new ProjectCheckpointError(
      'INTEGRITY_FAILURE',
      'Checkpoint snapshot project identity or revision does not match metadata.',
    );
  }
  const actualDigest = await sha256CanonicalJson(checkpoint.snapshot);
  if (
    typeof checkpoint.snapshotDigest !== 'string' ||
    actualDigest !== checkpoint.snapshotDigest ||
    checkpoint.integrityDigest !== checkpoint.snapshotDigest
  ) {
    throw new ProjectCheckpointError(
      'DIGEST_MISMATCH',
      'Checkpoint snapshot digest verification failed.',
    );
  }
  return checkpoint;
}

export async function reconstructProjectCheckpoint(params: {
  readonly checkpoint: ProjectCheckpointRecord;
  readonly journalEntries: readonly DurableEditJournalEntry[];
  readonly availableAssetIds: ReadonlySet<string>;
}): Promise<ProjectCheckpointCandidate> {
  const checkpoint = await verifyProjectCheckpoint(params.checkpoint);
  const snapshot = structuredClone(checkpoint.snapshot) as unknown as PersistedProjectRecord;
  if (!isPersistedProjectRecordValid(snapshot)) {
    throw new ProjectCheckpointError(
      'SNAPSHOT_INVALID',
      'Checkpoint snapshot failed project structural validation.',
    );
  }
  if (!snapshot.audioBlobId) {
    throw new ProjectCheckpointError('MISSING_ASSET', 'Checkpoint snapshot has no source asset reference.');
  }
  if (!params.availableAssetIds.has(snapshot.audioBlobId)) {
    throw new ProjectCheckpointError('MISSING_ASSET', 'Checkpoint source asset is unavailable.');
  }

  const laterEntries = params.journalEntries
    .filter((entry) =>
      (entry.projectSequence ?? entry.newRevision) > checkpoint.coveredJournalSequence &&
      entry.projectId === checkpoint.projectId,
    )
    .sort((a, b) =>
      (a.projectSequence ?? a.newRevision) - (b.projectSequence ?? b.newRevision),
    );

  let expectedSequence = checkpoint.coveredJournalSequence;
  let lastAppliedEntry: DurableEditJournalEntry | null = null;
  for (const entry of laterEntries) {
    const sequence = entry.projectSequence ?? entry.newRevision;
    if (sequence !== expectedSequence + 1) {
      throw new ProjectCheckpointError('JOURNAL_GAP', 'Journal sequence gap detected after checkpoint.');
    }
    expectedSequence = sequence;
    if (entry.operationState === 'PENDING' || entry.operationState === 'RECOVERY_REQUIRED') {
      throw new ProjectCheckpointError(
        'RECOVERY_REQUIRED',
        'Incomplete journal operation prevents reconstruction.',
      );
    }
    if (entry.operationState === 'FAILED') {
      throw new ProjectCheckpointError(
        'INTEGRITY_FAILURE',
        'Failed journal operation prevents reconstruction.',
      );
    }
    if (!isSupportedCheckpointMutation(entry)) {
      throw new ProjectCheckpointError(
        'UNSUPPORTED_MUTATION',
        `Mutation type "${entry.operationType}" is not replayable from the current journal payload.`,
      );
    }
    lastAppliedEntry = entry;
  }

  const reconstructedSnapshot = lastAppliedEntry
    ? {
        ...snapshot,
        editRevision: lastAppliedEntry.newRevision,
        latestJournalSequence:
          lastAppliedEntry.projectSequence ?? lastAppliedEntry.newRevision,
        latestEditTransactionId: lastAppliedEntry.transactionId,
        updatedAtMs: lastAppliedEntry.completedAtMs ?? lastAppliedEntry.createdAtMs,
      }
    : snapshot;
  if (!isPersistedProjectRecordValid(reconstructedSnapshot)) {
    throw new ProjectCheckpointError(
      'INVALID_PROJECT_STATE',
      'Reconstructed project candidate failed structural validation.',
    );
  }

  return {
    checkpoint,
    project: Object.freeze(structuredClone(reconstructedSnapshot)),
    appliedJournalEntries: Object.freeze([...laterEntries]),
  };
}

export function selectLatestVerifiedCheckpoint(
  candidates: readonly ProjectCheckpointRecord[],
  projectId: string,
): ProjectCheckpointSelectionResult {
  const matching = candidates
    .filter((checkpoint) => checkpoint.projectId === projectId)
    .sort((a, b) =>
      b.coveredJournalSequence - a.coveredJournalSequence ||
      b.createdAtMs - a.createdAtMs,
    );
  const rejected: { checkpointId: string; code: ProjectCheckpointFailureCode; message: string }[] = [];
  for (const checkpoint of matching) {
    if (checkpoint.lifecycleState !== 'VALID') {
      rejected.push({
        checkpointId: checkpoint.checkpointId,
        code: 'RECOVERY_REQUIRED',
        message: 'Checkpoint is pending or invalid.',
      });
      continue;
    }
    if (checkpoint.checkpointSchemaVersion !== '1.0.0') {
      rejected.push({
        checkpointId: checkpoint.checkpointId,
        code: 'UNKNOWN_SCHEMA',
        message: 'Checkpoint schema is unsupported.',
      });
      continue;
    }
    return { checkpoint, rejected };
  }
  return { checkpoint: null, rejected };
}
