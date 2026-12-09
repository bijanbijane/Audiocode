/**
 * AC-02-013 — HAMTA/CTC heavy alignment must not block the UI main thread.
 * This boundary defines the job protocol; execution may be main-thread in Node tests
 * but Studio must schedule via `scheduleHamtaAlignmentJob` (worker/microtask queue).
 */

export type HamtaAlignmentJobState =
  | 'QUEUED'
  | 'RUNNING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export interface HamtaAlignmentJobProgress {
  readonly jobId: string;
  readonly state: HamtaAlignmentJobState;
  readonly progressPct: number;
  readonly message?: string;
}

export interface HamtaAlignmentWorkerPort {
  readonly run: (
    jobId: string,
    work: (signal: AbortSignal, report: (pct: number, message?: string) => void) => Promise<unknown>,
  ) => Promise<unknown>;
  readonly cancel: (jobId: string) => void;
}

/**
 * Default Studio scheduler: offloads to a macrotask so React paint can proceed,
 * with cooperative cancel via AbortController. Replace with a dedicated Worker
 * without changing callers.
 */
export function createMacrotaskHamtaAlignmentWorkerPort(): HamtaAlignmentWorkerPort {
  const aborts = new Map<string, AbortController>();
  return {
    async run(jobId, work) {
      const ctrl = new AbortController();
      aborts.set(jobId, ctrl);
      try {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        if (ctrl.signal.aborted) {
          const err = new Error('HAMTA_ALIGNMENT_CANCELLED');
          (err as Error & { code?: string }).code = 'HAMTA_ALIGNMENT_CANCELLED';
          throw err;
        }
        return await work(ctrl.signal, () => undefined);
      } finally {
        aborts.delete(jobId);
      }
    },
    cancel(jobId) {
      aborts.get(jobId)?.abort();
      aborts.delete(jobId);
    },
  };
}

export async function scheduleHamtaAlignmentJob<T>(params: {
  readonly port: HamtaAlignmentWorkerPort;
  readonly jobId: string;
  readonly work: (signal: AbortSignal, report: (pct: number, message?: string) => void) => Promise<T>;
  readonly onProgress?: (progress: HamtaAlignmentJobProgress) => void;
}): Promise<T> {
  params.onProgress?.({ jobId: params.jobId, state: 'QUEUED', progressPct: 0 });
  params.onProgress?.({ jobId: params.jobId, state: 'RUNNING', progressPct: 1 });
  try {
    const result = await params.port.run(params.jobId, async (signal, report) => {
      return params.work(signal, (pct, message) => {
        params.onProgress?.({
          jobId: params.jobId,
          state: 'RUNNING',
          progressPct: Math.max(1, Math.min(99, Math.round(pct))),
          message,
        });
        report(pct, message);
      });
    });
    params.onProgress?.({ jobId: params.jobId, state: 'COMPLETED', progressPct: 100 });
    return result as T;
  } catch (err) {
    const cancelled =
      err instanceof Error &&
      (err.message.includes('CANCEL') || (err as { code?: string }).code === 'HAMTA_ALIGNMENT_CANCELLED');
    params.onProgress?.({
      jobId: params.jobId,
      state: cancelled ? 'CANCELLED' : 'FAILED',
      progressPct: 100,
      message: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}
