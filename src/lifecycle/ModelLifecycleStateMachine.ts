export type CanonicalModelLifecycleState =
  | 'DISCOVERED'
  | 'METADATA_VALIDATED'
  | 'SOURCE_VERIFIED'
  | 'DOWNLOAD_PENDING'
  | 'DOWNLOADING'
  | 'DOWNLOAD_PAUSED'
  | 'DOWNLOADED'
  | 'INTEGRITY_VERIFIED'
  | 'INTEGRITY_FAILED'
  | 'INSTALLING'
  | 'INSTALLED'
  | 'COMPATIBILITY_VERIFIED'
  | 'INCOMPATIBLE'
  | 'RUNTIME_INITIALIZED'
  | 'INFERENCE_VERIFIED'
  | 'ACTIVE'
  | 'ROLLBACK_PENDING'
  | 'UNINSTALLED'
  | 'FAILED';

export interface LifecycleTransitionEntry {
  readonly from: CanonicalModelLifecycleState;
  readonly to: CanonicalModelLifecycleState;
  readonly reason: string;
  readonly timestampMs: number;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export class ModelLifecycleStateMachine {
  private state: CanonicalModelLifecycleState;
  private verifiedSha256Hex?: string;
  private readonly history: LifecycleTransitionEntry[] = [];

  constructor(
    public readonly modelId: string,
    public readonly version: string,
    initialState: CanonicalModelLifecycleState = 'DISCOVERED',
    options?: { readonly verifiedSha256Hex?: string },
  ) {
    this.state = initialState;
    this.verifiedSha256Hex = options?.verifiedSha256Hex;
  }

  public getState(): CanonicalModelLifecycleState {
    return this.state;
  }

  public getVerifiedSha256Hex(): string | undefined {
    return this.verifiedSha256Hex;
  }

  public getHistory(): readonly LifecycleTransitionEntry[] {
    return [...this.history];
  }

  public transition(
    nextState: CanonicalModelLifecycleState,
    reason: string,
    metadata?: Readonly<Record<string, unknown>>,
  ): CanonicalModelLifecycleState {
    const entry: LifecycleTransitionEntry = {
      from: this.state,
      to: nextState,
      reason,
      timestampMs: Date.now(),
      metadata,
    };
    this.history.push(entry);
    this.state = nextState;
    if (metadata && typeof metadata.verifiedSha256Hex === 'string') {
      this.verifiedSha256Hex = metadata.verifiedSha256Hex;
    }
    return this.state;
  }
}
