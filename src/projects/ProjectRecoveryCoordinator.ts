export type ProjectRecoveryState =
  | 'NOT_REQUIRED'
  | 'INSPECTION_PENDING'
  | 'INTERRUPTED_OPERATIONS_FOUND'
  | 'RECOVERY_IN_PROGRESS'
  | 'CANDIDATE_RECONSTRUCTED'
  | 'CANDIDATE_VALIDATED'
  | 'RECOVERY_COMPLETED'
  | 'RECOVERY_PARTIAL'
  | 'RECOVERY_FAILED'
  | 'MANUAL_INTERVENTION_REQUIRED';

export type ProjectRecoveryFailureCode =
  | 'STORAGE_UNAVAILABLE'
  | 'CORRUPT_JOURNAL'
  | 'CORRUPT_CHECKPOINT'
  | 'MISSING_ASSET'
  | 'INVALID_REVISION'
  | 'PENDING_COMMIT'
  | 'UNSUPPORTED_MUTATION'
  | 'STALE_PROMOTION'
  | 'PROMOTION_FAILED'
  | 'UNKNOWN';

export interface ProjectRecoveryOutcome {
  readonly attemptId: string;
  readonly projectId: string;
  readonly state: ProjectRecoveryState;
  readonly selectedCheckpointId: string | null;
  readonly startingRevision: number;
  readonly resultingRevision: number | null;
  readonly examinedOperationIds: readonly string[];
  readonly skippedOperationIds: readonly string[];
  readonly completedAtMs: number;
  readonly failureCode?: ProjectRecoveryFailureCode;
  readonly failureMessage?: string;
  readonly manualInterventionRequired: boolean;
}

export interface ProjectRecoveryInspection {
  readonly state: ProjectRecoveryState;
  readonly interruptedOperationIds: readonly string[];
  readonly selectedCheckpointId: string | null;
  readonly startingRevision: number;
  readonly failureCode?: ProjectRecoveryFailureCode;
  readonly failureMessage?: string;
  readonly manualInterventionRequired: boolean;
}

export interface ProjectRecoveryExecutionResult extends ProjectRecoveryOutcome {
  readonly reconstructed: boolean;
  readonly promoted: boolean;
}

export class InvalidRecoveryTransitionError extends Error {
  constructor(
    readonly from: ProjectRecoveryState,
    readonly to: ProjectRecoveryState,
  ) {
    super(`Invalid recovery transition ${from} -> ${to}.`);
    this.name = 'InvalidRecoveryTransitionError';
  }
}

const TERMINAL_STATES = new Set<ProjectRecoveryState>([
  'NOT_REQUIRED',
  'RECOVERY_COMPLETED',
  'RECOVERY_PARTIAL',
  'RECOVERY_FAILED',
  'MANUAL_INTERVENTION_REQUIRED',
]);

const ALLOWED: Readonly<Record<ProjectRecoveryState, readonly ProjectRecoveryState[]>> = {
  NOT_REQUIRED: [],
  INSPECTION_PENDING: [
    'NOT_REQUIRED',
    'INTERRUPTED_OPERATIONS_FOUND',
    'RECOVERY_FAILED',
    'MANUAL_INTERVENTION_REQUIRED',
  ],
  INTERRUPTED_OPERATIONS_FOUND: [
    'RECOVERY_IN_PROGRESS',
    'RECOVERY_FAILED',
    'MANUAL_INTERVENTION_REQUIRED',
  ],
  RECOVERY_IN_PROGRESS: [
    'CANDIDATE_RECONSTRUCTED',
    'RECOVERY_FAILED',
    'MANUAL_INTERVENTION_REQUIRED',
  ],
  CANDIDATE_RECONSTRUCTED: [
    'CANDIDATE_VALIDATED',
    'RECOVERY_FAILED',
    'MANUAL_INTERVENTION_REQUIRED',
  ],
  CANDIDATE_VALIDATED: [
    'RECOVERY_COMPLETED',
    'RECOVERY_PARTIAL',
    'RECOVERY_FAILED',
  ],
  RECOVERY_COMPLETED: [],
  RECOVERY_PARTIAL: [],
  RECOVERY_FAILED: [],
  MANUAL_INTERVENTION_REQUIRED: [],
};

export function transitionProjectRecovery(
  from: ProjectRecoveryState,
  to: ProjectRecoveryState,
): void {
  if (TERMINAL_STATES.has(from)) {
    throw new InvalidRecoveryTransitionError(from, to);
  }
  if (!ALLOWED[from].includes(to)) {
    throw new InvalidRecoveryTransitionError(from, to);
  }
}

export function createRecoveryAttemptId(
  projectId: string,
  nowMs = Date.now(),
): string {
  return `recovery_${projectId}_${nowMs.toString(36)}`;
}
