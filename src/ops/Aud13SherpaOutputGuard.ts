/**
 * AC-13-013 — Bounded stdout/stderr for Sherpa single-file path (parity with batch).
 */
export const SHERPA_SINGLE_STDOUT_CAP_BYTES = 32 * 1024 * 1024;
export const SHERPA_SINGLE_STDERR_TAIL_BYTES = 64 * 1024;

export class Aud13BoundedOutputCollector {
  private stdoutBytes = 0;
  private readonly stdoutChunks: Buffer[] = [];
  private stderrTail = '';
  private terminated = false;
  private readonly onCap: () => void;

  constructor(
    private readonly maxStdoutBytes = SHERPA_SINGLE_STDOUT_CAP_BYTES,
    private readonly maxStderrTail = SHERPA_SINGLE_STDERR_TAIL_BYTES,
    onCap?: () => void,
  ) {
    this.onCap = onCap ?? (() => undefined);
  }

  public pushStdout(chunk: Buffer): void {
    if (this.terminated) return;
    this.stdoutBytes += chunk.byteLength;
    if (this.stdoutBytes > this.maxStdoutBytes) {
      this.terminated = true;
      this.onCap();
      throw new Error('SHERPA_STDOUT_CAP_EXCEEDED');
    }
    if (this.stdoutChunks.length < 4096) this.stdoutChunks.push(Buffer.from(chunk));
  }

  public pushStderr(chunk: Buffer): void {
    if (this.terminated) return;
    this.stderrTail = `${this.stderrTail}${chunk.toString('utf8')}`.slice(-this.maxStderrTail);
  }

  public getStdoutText(): string {
    return this.stdoutChunks.map((c) => c.toString('utf8')).join('');
  }

  public getStderrTail(): string {
    return this.stderrTail;
  }

  public wasTerminated(): boolean {
    return this.terminated;
  }
}
