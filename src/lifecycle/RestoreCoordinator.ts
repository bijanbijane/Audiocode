export type RestoreLifecycleState =
  | 'IDLE'
  | 'FILE_SELECTED'
  | 'ARCHIVE_INSPECTION'
  | 'MANIFEST_VALIDATION'
  | 'SCHEMA_VALIDATION'
  | 'INTEGRITY_VALIDATION'
  | 'COMPATIBILITY_CHECK'
  | 'CONTENT_VALIDATION'
  | 'DESTINATION_CHECK'
  | 'RESTORE_PREPARATION'
  | 'CANDIDATE_WRITING'
  | 'CANDIDATE_VERIFICATION'
  | 'AWAITING_USER_CONFIRMATION'
  | 'PROMOTION_PENDING'
  | 'PROMOTING'
  | 'POST_RESTORE_VERIFICATION'
  | 'RESTORE_COMPLETED'
  | 'RESTORE_PARTIAL'
  | 'RESTORE_FAILED'
  | 'RESTORE_CANCELLED'
  | 'MANUAL_INTERVENTION_REQUIRED';

export class InvalidRestoreTransitionError extends Error {
  constructor(
    readonly from: RestoreLifecycleState,
    readonly to: RestoreLifecycleState,
  ) {
    super(`Invalid restore transition ${from} -> ${to}.`);
    this.name = 'InvalidRestoreTransitionError';
  }
}

const TERMINAL = new Set<RestoreLifecycleState>([
  'RESTORE_COMPLETED',
  'RESTORE_PARTIAL',
  'RESTORE_FAILED',
  'RESTORE_CANCELLED',
  'MANUAL_INTERVENTION_REQUIRED',
]);

const ALLOWED: Readonly<Record<RestoreLifecycleState, readonly RestoreLifecycleState[]>> = {
  IDLE: ['FILE_SELECTED'],
  FILE_SELECTED: ['ARCHIVE_INSPECTION', 'RESTORE_CANCELLED', 'RESTORE_FAILED'],
  ARCHIVE_INSPECTION: ['MANIFEST_VALIDATION', 'RESTORE_CANCELLED', 'RESTORE_FAILED'],
  MANIFEST_VALIDATION: ['SCHEMA_VALIDATION', 'RESTORE_FAILED', 'RESTORE_CANCELLED'],
  SCHEMA_VALIDATION: ['INTEGRITY_VALIDATION', 'RESTORE_FAILED'],
  INTEGRITY_VALIDATION: ['COMPATIBILITY_CHECK', 'RESTORE_FAILED', 'RESTORE_CANCELLED'],
  COMPATIBILITY_CHECK: ['CONTENT_VALIDATION', 'RESTORE_FAILED'],
  CONTENT_VALIDATION: ['DESTINATION_CHECK', 'RESTORE_FAILED'],
  DESTINATION_CHECK: ['RESTORE_PREPARATION', 'AWAITING_USER_CONFIRMATION', 'RESTORE_FAILED'],
  RESTORE_PREPARATION: ['CANDIDATE_WRITING', 'RESTORE_FAILED', 'RESTORE_CANCELLED'],
  CANDIDATE_WRITING: ['CANDIDATE_VERIFICATION', 'RESTORE_FAILED', 'RESTORE_CANCELLED'],
  CANDIDATE_VERIFICATION: ['AWAITING_USER_CONFIRMATION', 'PROMOTION_PENDING', 'RESTORE_FAILED'],
  AWAITING_USER_CONFIRMATION: ['PROMOTION_PENDING', 'RESTORE_CANCELLED', 'RESTORE_FAILED'],
  PROMOTION_PENDING: ['PROMOTING', 'RESTORE_FAILED', 'RESTORE_CANCELLED'],
  PROMOTING: ['POST_RESTORE_VERIFICATION', 'RESTORE_FAILED', 'MANUAL_INTERVENTION_REQUIRED'],
  POST_RESTORE_VERIFICATION: ['RESTORE_COMPLETED', 'RESTORE_PARTIAL', 'RESTORE_FAILED'],
  RESTORE_COMPLETED: [],
  RESTORE_PARTIAL: [],
  RESTORE_FAILED: [],
  RESTORE_CANCELLED: [],
  MANUAL_INTERVENTION_REQUIRED: [],
};

export function transitionRestoreState(
  from: RestoreLifecycleState,
  to: RestoreLifecycleState,
): void {
  if (TERMINAL.has(from)) {
    throw new InvalidRestoreTransitionError(from, to);
  }
  if (!ALLOWED[from].includes(to)) {
    throw new InvalidRestoreTransitionError(from, to);
  }
}

export interface RestoreCandidateRecord {
  readonly candidateId: string;
  readonly restoreAttemptId: string;
  readonly originalProjectId: string;
  readonly targetProjectId: string;
  readonly state: RestoreLifecycleState;
  readonly restoredProject: Readonly<Record<string, unknown>>;
  readonly sourceAssets: Readonly<Record<string, Uint8Array>>;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly promotedProjectId?: string;
}
