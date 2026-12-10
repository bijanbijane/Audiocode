/**
 * AC-02-008 — In-memory job managers lose state on process restart.
 * Honest policy: unfinished jobs become TERMINAL_FAILED_AFTER_RESTART; no silent resume.
 */

export const PROCESSING_JOB_DURABILITY_POLICY = {
  findingId: 'AC-02-008',
  status: 'CLOSED_WITH_LIMIT' as const,
  persistence: 'IN_MEMORY_ONLY' as const,
  survivesProcessRestart: false,
  unfinishedJobsAfterRestart: 'TERMINAL_FAILED_AFTER_RESTART' as const,
  longFormAsync: 'NOT_IMPLEMENTED_501' as const,
  rationale:
    'ProcessingJobManager and PlatformDataPlaneGateway keep jobs in process memory. After restart, callers must treat prior non-terminal jobs as failed; long_form_async remains HTTP 501.',
} as const;

export type RestartJobFate = 'TERMINAL_FAILED_AFTER_RESTART' | 'UNKNOWN';

export function fateOfInMemoryJobAfterRestart(params: {
  readonly hadDurableStore: boolean;
  readonly priorState: string;
}): RestartJobFate {
  if (params.hadDurableStore) return 'UNKNOWN';
  if (
    params.priorState === 'COMPLETED' ||
    params.priorState === 'FAILED' ||
    params.priorState === 'CANCELLED' ||
    params.priorState === 'EXPIRED'
  ) {
    return 'TERMINAL_FAILED_AFTER_RESTART';
  }
  return PROCESSING_JOB_DURABILITY_POLICY.unfinishedJobsAfterRestart;
}
