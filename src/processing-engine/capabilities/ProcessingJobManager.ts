import type {
  CanonicalOperationEnvelope,
  CanonicalOperationResult,
} from './CanonicalCapabilityContracts';
import { ProcessingCapabilityRegistry } from './CapabilityRegistry';

export type ProcessingJobStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'FAILED';

export interface ProcessingJobRecord {
  readonly job_id: string;
  readonly owner_id: string;
  readonly idempotency_key: string;
  readonly capability_id: string;
  readonly status: ProcessingJobStatus;
  readonly created_at_iso: string;
  readonly updated_at_iso: string;
  readonly result?: CanonicalOperationResult;
  readonly error?: string;
}

export class ProcessingJobManager {
  private readonly registry: ProcessingCapabilityRegistry;
  private readonly jobs = new Map<string, ProcessingJobRecord>();
  private readonly idempotencyIndex = new Map<string, string>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(options: { readonly registry: ProcessingCapabilityRegistry }) {
    this.registry = options.registry;
  }

  public getTrackedJobCount(): number {
    return this.jobs.size;
  }

  public submitJob(
    envelope: CanonicalOperationEnvelope,
    options?: { readonly deferExecutionMs?: number; readonly ownerId?: string },
  ): { readonly job: ProcessingJobRecord; readonly deduplicated: boolean } {
    const ownerId = options?.ownerId ?? 'public';
    const idempKey = envelope?.idempotency_key || envelope?.request_id || `req_${Date.now()}`;
    const ownerScopedKey = `${ownerId}::${idempKey}`;
    const existingId = this.idempotencyIndex.get(ownerScopedKey);
    if (existingId) {
      const existing = this.jobs.get(existingId);
      if (existing) {
        return { job: existing, deduplicated: true };
      }
    }

    const jobId = `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const now = new Date().toISOString();
    const record: ProcessingJobRecord = {
      job_id: jobId,
      owner_id: ownerId,
      idempotency_key: idempKey,
      capability_id: envelope?.capability_id ?? 'speech.transcription',
      status: 'QUEUED',
      created_at_iso: now,
      updated_at_iso: now,
    };
    this.jobs.set(jobId, record);
    this.idempotencyIndex.set(ownerScopedKey, jobId);

    const delay = Math.max(0, options?.deferExecutionMs ?? 0);
    const timer = setTimeout(() => {
      this.timers.delete(jobId);
      const current = this.jobs.get(jobId);
      if (!current || current.status === 'CANCELLED') return;
      this.jobs.set(jobId, {
        ...current,
        status: 'RUNNING',
        updated_at_iso: new Date().toISOString(),
      });
      void this.registry
        .executeEnvelope(envelope)
        .then((res) => {
          const latest = this.jobs.get(jobId);
          if (!latest || latest.status === 'CANCELLED') return;
          this.jobs.set(jobId, {
            ...latest,
            status: 'COMPLETED',
            result: res,
            updated_at_iso: new Date().toISOString(),
          });
        })
        .catch((err) => {
          const latest = this.jobs.get(jobId);
          if (!latest || latest.status === 'CANCELLED') return;
          this.jobs.set(jobId, {
            ...latest,
            status: 'FAILED',
            error: err instanceof Error ? err.message : String(err),
            updated_at_iso: new Date().toISOString(),
          });
        });
    }, delay);
    if (typeof timer.unref === 'function') timer.unref();
    this.timers.set(jobId, timer);

    return { job: record, deduplicated: false };
  }

  public listJobs(limit = 50, ownerId?: string): ProcessingJobRecord[] {
    const all = Array.from(this.jobs.values());
    const filtered = ownerId ? all.filter((j) => j.owner_id === ownerId) : all;
    return filtered.slice(-limit).reverse();
  }

  public getJob(jobId: string, ownerId?: string): ProcessingJobRecord | null {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    if (ownerId && job.owner_id !== ownerId) return null;
    return job;
  }

  public cancelJob(jobId: string, ownerId?: string): ProcessingJobRecord | null {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    if (ownerId && job.owner_id !== ownerId) return null;
    const t = this.timers.get(jobId);
    if (t) {
      clearTimeout(t);
      this.timers.delete(jobId);
    }
    const cancelled: ProcessingJobRecord = {
      ...job,
      status: 'CANCELLED',
      updated_at_iso: new Date().toISOString(),
    };
    this.jobs.set(jobId, cancelled);
    return cancelled;
  }
}
