/**
 * AC-02-013 / AC-15-014 — HAMTA heavy alignment scheduling boundary.
 *
 * Honest semantics: the default Studio port is cooperative main-thread chunking
 * (yields to the event loop between chunks). It is NOT an off-main-thread Worker.
 * A future dedicated Worker can replace the port without changing callers.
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

export type HamtaAlignmentProgressReporter = (
  pct: number,
  message?: string,
) => void | Promise<void>;

export interface HamtaAlignmentWorkerPort {
  readonly run: (
    jobId: string,
    work: (
      signal: AbortSignal,
      report: HamtaAlignmentProgressReporter,
    ) => Promise<unknown>,
  ) => Promise<unknown>;
  readonly cancel: (jobId: string) => void;
  /** True only when work executes off the UI/main JS context. */
  readonly executesOffMainThread: boolean;
}

function cancelledError(): Error {
  const err = new Error('HAMTA_ALIGNMENT_CANCELLED');
  (err as Error & { code?: string }).code = 'HAMTA_ALIGNMENT_CANCELLED';
  return err;
}

/** Yield to the event loop so cancel/progress handlers can run (cooperative). */
export function yieldCooperativeHamtaChunk(delayMs = 0): Promise<void> {
  const ms = Number.isFinite(delayMs) && delayMs > 0 ? Math.trunc(delayMs) : 0;
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * @deprecated Prefer createCooperativeChunkedHamtaAlignmentWorkerPort.
 * Legacy single macrotask yield — still main-thread; does not chunk heavy work.
 */
export function createMacrotaskHamtaAlignmentWorkerPort(): HamtaAlignmentWorkerPort {
  const aborts = new Map<string, AbortController>();
  return {
    executesOffMainThread: false,
    async run(jobId, work) {
      const ctrl = new AbortController();
      aborts.set(jobId, ctrl);
      try {
        await yieldCooperativeHamtaChunk(0);
        if (ctrl.signal.aborted) throw cancelledError();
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

/**
 * AC-15-014 — Cooperative chunked main-thread port.
 * Yields between progress reports so AbortSignal cancel can be observed and the
 * UI event loop can paint. Does not claim off-thread execution.
 */
export function createCooperativeChunkedHamtaAlignmentWorkerPort(options?: {
  readonly yieldDelayMs?: number;
}): HamtaAlignmentWorkerPort {
  const aborts = new Map<string, AbortController>();
  const yieldDelayMs =
    typeof options?.yieldDelayMs === 'number' && Number.isFinite(options.yieldDelayMs)
      ? Math.max(0, Math.trunc(options.yieldDelayMs))
      : 0;
  return {
    executesOffMainThread: false,
    async run(jobId, work) {
      const ctrl = new AbortController();
      aborts.set(jobId, ctrl);
      try {
        await yieldCooperativeHamtaChunk(yieldDelayMs);
        if (ctrl.signal.aborted) throw cancelledError();
        return await work(ctrl.signal, async (_pct, _message) => {
          await yieldCooperativeHamtaChunk(yieldDelayMs);
          if (ctrl.signal.aborted) throw cancelledError();
        });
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
  readonly work: (
    signal: AbortSignal,
    report: HamtaAlignmentProgressReporter,
  ) => Promise<T>;
  readonly onProgress?: (progress: HamtaAlignmentJobProgress) => void;
}): Promise<T> {
  params.onProgress?.({ jobId: params.jobId, state: 'QUEUED', progressPct: 0 });
  params.onProgress?.({ jobId: params.jobId, state: 'RUNNING', progressPct: 1 });
  try {
    const result = await params.port.run(params.jobId, async (signal, report) => {
      return params.work(signal, async (pct, message) => {
        params.onProgress?.({
          jobId: params.jobId,
          state: 'RUNNING',
          progressPct: Math.max(1, Math.min(99, Math.round(pct))),
          message,
        });
        await report(pct, message);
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
