export type DurableCommitLifecycleState =
  | 'CREATED'
  | 'VALIDATED'
  | 'PREPARING'
  | 'WRITING'
  | 'VERIFYING'
  | 'COMMITTED'
  | 'FAILED'
  | 'ABORTED'
  | 'RECOVERY_REQUIRED';

export type DurableCommitFailureCode =
  | 'VALIDATION_FAILURE'
  | 'STORAGE_UNAVAILABLE'
  | 'PERMISSION_DENIED'
  | 'QUOTA_EXCEEDED'
  | 'ASSET_WRITE_FAILED'
  | 'METADATA_WRITE_FAILED'
  | 'TRANSACTION_ABORTED'
  | 'INTEGRITY_VERIFICATION_FAILED'
  | 'STALE_VERSION'
  | 'DUPLICATE_OPERATION_CONFLICT'
  | 'FINALIZATION_FAILED'
  | 'RECOVERY_REQUIRED'
  | 'UNKNOWN';

export interface DurableCommitOperation {
  readonly operationId: string;
  readonly projectId: string;
  readonly sourceAssetId: string;
  readonly sourceAudioHash: string;
  readonly payloadDigest: string;
  readonly previousRevision: number;
  readonly newRevision: number;
  readonly state: DurableCommitLifecycleState;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly failureCode?: DurableCommitFailureCode;
  readonly failureMessage?: string;
}

const TERMINAL_STATES = new Set<DurableCommitLifecycleState>([
  'COMMITTED',
  'FAILED',
  'ABORTED',
]);

const ALLOWED_TRANSITIONS: Readonly<Record<DurableCommitLifecycleState, readonly DurableCommitLifecycleState[]>> = {
  CREATED: ['VALIDATED', 'ABORTED', 'FAILED'],
  VALIDATED: ['PREPARING', 'ABORTED', 'FAILED'],
  PREPARING: ['WRITING', 'ABORTED', 'FAILED', 'RECOVERY_REQUIRED'],
  WRITING: ['VERIFYING', 'ABORTED', 'FAILED', 'RECOVERY_REQUIRED'],
  VERIFYING: ['COMMITTED', 'FAILED', 'RECOVERY_REQUIRED', 'ABORTED'],
  COMMITTED: [],
  FAILED: [],
  ABORTED: [],
  RECOVERY_REQUIRED: ['PREPARING', 'WRITING', 'VERIFYING', 'ABORTED'],
};

export class InvalidCommitTransitionError extends Error {
  constructor(
    readonly operationId: string,
    readonly from: DurableCommitLifecycleState,
    readonly to: DurableCommitLifecycleState,
  ) {
    super(`Invalid commit transition ${from} -> ${to} for operation ${operationId}.`);
    this.name = 'InvalidCommitTransitionError';
  }
}

export function transitionDurableCommit(
  operation: DurableCommitOperation,
  next: DurableCommitLifecycleState,
  nowMs = Date.now(),
  failure?: {
    readonly code: DurableCommitFailureCode;
    readonly message: string;
  },
): DurableCommitOperation {
  if (TERMINAL_STATES.has(operation.state)) {
    throw new InvalidCommitTransitionError(operation.operationId, operation.state, next);
  }
  if (!(ALLOWED_TRANSITIONS[operation.state] as readonly DurableCommitLifecycleState[]).includes(next)) {
    throw new InvalidCommitTransitionError(operation.operationId, operation.state, next);
  }
  return Object.freeze({
    ...operation,
    state: next,
    updatedAtMs: nowMs,
    ...(failure ? { failureCode: failure.code, failureMessage: failure.message } : {}),
  });
}

export function createDurableCommitOperation(params: {
  readonly operationId: string;
  readonly projectId: string;
  readonly sourceAssetId: string;
  readonly sourceAudioHash: string;
  readonly payloadDigest: string;
  readonly previousRevision: number;
  readonly newRevision: number;
  readonly nowMs?: number;
}): DurableCommitOperation {
  const nowMs = params.nowMs ?? Date.now();
  return Object.freeze({
    operationId: params.operationId,
    projectId: params.projectId,
    sourceAssetId: params.sourceAssetId,
    sourceAudioHash: params.sourceAudioHash,
    payloadDigest: params.payloadDigest,
    previousRevision: params.previousRevision,
    newRevision: params.newRevision,
    state: 'CREATED',
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  });
}

export function isCompatibleDurableCommitOperation(
  existing: DurableCommitOperation,
  requested: DurableCommitOperation,
): boolean {
  return (
    existing.projectId === requested.projectId &&
    existing.sourceAssetId === requested.sourceAssetId &&
    existing.sourceAudioHash === requested.sourceAudioHash &&
    existing.payloadDigest === requested.payloadDigest &&
    existing.previousRevision === requested.previousRevision &&
    existing.newRevision === requested.newRevision
  );
}
