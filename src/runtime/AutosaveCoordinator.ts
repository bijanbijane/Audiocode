export type AutosaveState = 'CLEAN' | 'DIRTY' | 'SAVING' | 'SAVED' | 'ERROR';

export interface AutosaveMutation<T> {
  readonly projectId: string;
  readonly expectedRevision: number;
  readonly changeId: string;
  readonly value: T;
}

export class AutosaveCoordinator<T> {
  private readonly saveFn: (mutation: AutosaveMutation<T>) => Promise<boolean>;
  private readonly onStateChange: (state: AutosaveState) => void;
  private readonly debounceMs: number;
  private readonly maxRetries: number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pending: AutosaveMutation<T> | null = null;
  private disposed = false;

  public constructor(
    saveFn: (mutation: AutosaveMutation<T>) => Promise<boolean>,
    onStateChange: (state: AutosaveState) => void,
    opts?: { debounceMs?: number; maxDelayMs?: number; maxRetries?: number },
  ) {
    this.saveFn = saveFn;
    this.onStateChange = onStateChange;
    this.debounceMs = opts?.debounceMs ?? 650;
    this.maxRetries = opts?.maxRetries ?? 2;
  }

  public schedule(mutation: AutosaveMutation<T>): void {
    if (this.disposed) return;
    this.pending = mutation;
    this.onStateChange('DIRTY');
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.flush();
    }, this.debounceMs);
  }

  public async flush(): Promise<boolean> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.pending || this.disposed) return true;
    const mutation = this.pending;
    this.pending = null;
    this.onStateChange('SAVING');
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const ok = await this.saveFn(mutation);
        if (ok) {
          this.onStateChange('SAVED');
          return true;
        }
      } catch {
        // retry
      }
    }
    this.onStateChange('ERROR');
    return false;
  }

  public dispose(): void {
    this.disposed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pending = null;
  }
}
