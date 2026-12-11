export type AutosaveState =
  | 'CLEAN'
  | 'DIRTY'
  | 'SCHEDULED'
  | 'SAVING'
  | 'SAVED'
  | 'SAVE_FAILED'
  | 'CONFLICT_DETECTED'
  | 'RECOVERY_REQUIRED';

export interface AutosavePendingMutation<T> {
  readonly projectId: string;
  readonly expectedRevision: number;
  readonly changeId: string;
  readonly value: T;
  readonly createdAtMs: number;
  readonly lastMutationAtMs: number;
}

export interface AutosaveCoordinatorOptions {
  readonly debounceMs?: number;
  readonly maxDelayMs?: number;
  readonly maxRetries?: number;
  readonly nowMs?: () => number;
}

export class AutosaveCoordinator<T> {
  private pending: AutosavePendingMutation<T> | null = null;
  private state: AutosaveState = 'CLEAN';
  private timer: ReturnType<typeof setTimeout> | null = null;
  private firstScheduledAtMs: number | null = null;
  private retryCount = 0;
  private readonly debounceMs: number;
  private readonly maxDelayMs: number;
  private readonly maxRetries: number;
  private readonly nowMs: () => number;

  constructor(
    private readonly persist: (mutation: AutosavePendingMutation<T>) => Promise<boolean>,
    private readonly onStateChange: (state: AutosaveState) => void,
    options: AutosaveCoordinatorOptions = {},
  ) {
    this.debounceMs = options.debounceMs ?? 650;
    this.maxDelayMs = options.maxDelayMs ?? 5000;
    this.maxRetries = options.maxRetries ?? 2;
    this.nowMs = options.nowMs ?? Date.now;
  }

  public getState(): AutosaveState {
    return this.state;
  }

  public getPendingMutation(): AutosavePendingMutation<T> | null {
    return this.pending;
  }

  public schedule(params: {
    readonly projectId: string;
    readonly expectedRevision: number;
    readonly changeId: string;
    readonly value: T;
  }): void {
    const now = this.nowMs();
    if (
      this.pending &&
      this.pending.projectId !== params.projectId
    ) {
      throw new Error(
        'AUTOSAVE_PROJECT_SWITCH: Pending autosave belongs to a different project.',
      );
    }
    this.pending = {
      projectId: params.projectId,
      expectedRevision: params.expectedRevision,
      changeId: params.changeId,
      value: params.value,
      createdAtMs: this.pending?.createdAtMs ?? now,
      lastMutationAtMs: now,
    };
    this.retryCount = 0;
    this.firstScheduledAtMs ??= now;
    this.setState(this.pending ? 'DIRTY' : 'DIRTY');
    this.setState('SCHEDULED');
    this.arm();
  }

  public cancel(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /**
   * Clears any armed timer and drops the pending mutation without persisting.
   * Use only with explicit unsaved-work semantics at a project-switch barrier.
   */
  public cancelPendingMutation(): void {
    this.cancel();
    this.pending = null;
    this.firstScheduledAtMs = null;
    this.retryCount = 0;
    this.setState('CLEAN');
  }

  public async flush(): Promise<boolean> {
    this.cancel();
    if (!this.pending) {
      this.setState('CLEAN');
      return true;
    }
    return this.executeSave();
  }

  /**
   * Explicit project-switch barrier: either flush+await the pending project mutation,
   * or cancel it with deliberate unsaved semantics. After this returns, schedules for
   * a different projectId are allowed.
   */
  public async beginProjectSwitch(params: {
    readonly mode: 'flush' | 'cancel';
  }): Promise<{ readonly flushed: boolean; readonly cancelled: boolean }> {
    if (params.mode === 'cancel') {
      const hadPending = this.pending !== null;
      this.cancelPendingMutation();
      return { flushed: false, cancelled: hadPending };
    }
    const flushed = await this.flush();
    return { flushed, cancelled: false };
  }

  private arm(): void {
    this.cancel();
    const now = this.nowMs();
    const elapsed =
      this.firstScheduledAtMs === null ? 0 : now - this.firstScheduledAtMs;
    const delay = Math.max(
      0,
      Math.min(this.debounceMs, this.maxDelayMs - elapsed),
    );
    this.timer = setTimeout(() => {
      void this.executeSave();
    }, delay);
  }

  private async executeSave(): Promise<boolean> {
    if (!this.pending) {
      this.setState('CLEAN');
      return true;
    }
    const mutation = this.pending;
    this.setState('SAVING');
    try {
      const saved = await this.persist(mutation);
      if (saved) {
        if (this.pending === mutation) this.pending = null;
        this.firstScheduledAtMs = null;
        this.retryCount = 0;
        this.setState('SAVED');
        return true;
      }
      this.setState('SAVE_FAILED');
      return false;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Autosave failed.';
      if (/conflict|stale|revision/i.test(message)) {
        this.setState('CONFLICT_DETECTED');
        return false;
      }
      if (this.retryCount < this.maxRetries) {
        this.retryCount += 1;
        this.setState('SAVE_FAILED');
        this.arm();
        return false;
      }
      this.setState('SAVE_FAILED');
      return false;
    }
  }

  private setState(next: AutosaveState): void {
    this.state = next;
    this.onStateChange(next);
  }
}
