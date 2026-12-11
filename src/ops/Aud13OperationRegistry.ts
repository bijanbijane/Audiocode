/**
 * AC-13-015 — Operation registry for cancel/dispose quiescence.
 * Cancel must stop real work; dispose only after QUIESCED.
 */
export type OperationState = 'RUNNING' | 'CANCELLING' | 'QUIESCED';

export interface RegisteredOperation {
  readonly id: string;
  readonly kind: 'VAD' | 'ASR' | 'OTHER';
  state: OperationState;
  readonly abort: AbortController;
  readonly startedAtMs: number;
  reservationBytes: number;
}

export class Aud13OperationRegistry {
  private readonly ops = new Map<string, RegisteredOperation>();
  private lifecycleChain: Promise<void> = Promise.resolve();

  public get size(): number {
    return this.ops.size;
  }

  public listActive(): readonly RegisteredOperation[] {
    return [...this.ops.values()].filter((o) => o.state !== 'QUIESCED');
  }

  public register(params: {
    readonly id: string;
    readonly kind: RegisteredOperation['kind'];
    readonly reservationBytes?: number;
  }): RegisteredOperation {
    const existing = this.ops.get(params.id);
    if (existing && existing.state !== 'QUIESCED') {
      throw new Error(`OPERATION_ALREADY_ACTIVE:${params.id}`);
    }
    const op: RegisteredOperation = {
      id: params.id,
      kind: params.kind,
      state: 'RUNNING',
      abort: new AbortController(),
      startedAtMs: Date.now(),
      reservationBytes: params.reservationBytes ?? 0,
    };
    this.ops.set(params.id, op);
    return op;
  }

  public get(id: string): RegisteredOperation | undefined {
    return this.ops.get(id);
  }

  public markCancelling(id: string): AbortSignal {
    const op = this.ops.get(id);
    if (!op) throw new Error(`OPERATION_NOT_FOUND:${id}`);
    if (op.state === 'QUIESCED') return op.abort.signal;
    op.state = 'CANCELLING';
    if (!op.abort.signal.aborted) op.abort.abort();
    return op.abort.signal;
  }

  public markQuiesced(id: string): void {
    const op = this.ops.get(id);
    if (!op) return;
    op.state = 'QUIESCED';
    op.reservationBytes = 0;
    this.ops.delete(id);
  }

  public async cancelAll(): Promise<void> {
    for (const op of [...this.ops.values()]) {
      this.markCancelling(op.id);
    }
  }

  /** Serialize lifecycle commands (cancel/dispose/load). */
  public serialize<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.lifecycleChain.then(fn, fn);
    this.lifecycleChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  public async waitUntilQuiesced(timeoutMs = 30_000): Promise<void> {
    const started = Date.now();
    while (this.listActive().length > 0) {
      if (Date.now() - started > timeoutMs) {
        throw new Error('OPERATION_QUIESCE_TIMEOUT');
      }
      await new Promise((r) => setTimeout(r, 5));
    }
  }

  public assertCanDispose(): void {
    const active = this.listActive();
    if (active.length > 0) {
      throw new Error(`DISPOSE_BEFORE_QUIESCENCE:${active.map((a) => a.id).join(',')}`);
    }
  }
}
