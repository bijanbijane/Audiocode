export type ShahabResilienceJobState =
  | 'ACCEPTED'
  | 'VALIDATING'
  | 'INITIALIZING'
  | 'PROCESSING'
  | 'FINALIZING'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'FAILED';

export class SHAHABJobStateMachine {
  private state: ShahabResilienceJobState;
  private readonly history: Array<{
    readonly from: ShahabResilienceJobState;
    readonly to: ShahabResilienceJobState;
    readonly atMs: number;
  }> = [];

  constructor(initialState: ShahabResilienceJobState = 'ACCEPTED') {
    this.state = initialState;
  }

  public getState(): ShahabResilienceJobState {
    return this.state;
  }

  public transition(next: ShahabResilienceJobState): ShahabResilienceJobState {
    this.history.push({ from: this.state, to: next, atMs: Date.now() });
    this.state = next;
    return this.state;
  }

  public getHistory() {
    return [...this.history];
  }
}
