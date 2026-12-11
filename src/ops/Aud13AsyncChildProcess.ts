/**
 * AC-13-014 — Async ffprobe/ffmpeg with AbortSignal, timeout, bounded stdout/stderr.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

export const DEFAULT_CHILD_STDOUT_CAP_BYTES = 8 * 1024 * 1024;
export const DEFAULT_CHILD_STDERR_CAP_BYTES = 1 * 1024 * 1024;

export interface AsyncChildResult {
  readonly code: number;
  readonly stdout: Buffer;
  readonly stderr: Buffer;
}

export async function runAsyncChild(params: {
  readonly command: string;
  readonly args: readonly string[];
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly maxStdoutBytes?: number;
  readonly maxStderrBytes?: number;
}): Promise<AsyncChildResult> {
  if (params.signal?.aborted) throw new Error('CHILD_ABORTED');
  const maxOut = params.maxStdoutBytes ?? DEFAULT_CHILD_STDOUT_CAP_BYTES;
  const maxErr = params.maxStderrBytes ?? DEFAULT_CHILD_STDERR_CAP_BYTES;
  const timeoutMs = params.timeoutMs ?? 60_000;

  return await new Promise<AsyncChildResult>((resolve, reject) => {
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(params.command, [...params.args], {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      }) as unknown as ChildProcessWithoutNullStreams;
    } catch (err) {
      reject(err);
      return;
    }

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let outBytes = 0;
    let errBytes = 0;
    let settled = false;
    let timedOut = false;
    let aborted = false;

    const cleanup = () => {
      params.signal?.removeEventListener('abort', onAbort);
      clearTimeout(timer);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      reject(err);
    };

    const onAbort = () => {
      aborted = true;
      fail(new Error('CHILD_ABORTED'));
    };

    if (params.signal) {
      if (params.signal.aborted) {
        onAbort();
        return;
      }
      params.signal.addEventListener('abort', onAbort, { once: true });
    }

    const timer = setTimeout(() => {
      timedOut = true;
      fail(new Error('CHILD_TIMEOUT'));
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      outBytes += chunk.byteLength;
      if (outBytes > maxOut) {
        fail(new Error('CHILD_STDOUT_CAP_EXCEEDED'));
        return;
      }
      stdoutChunks.push(Buffer.from(chunk));
    });
    child.stderr.on('data', (chunk: Buffer) => {
      errBytes += chunk.byteLength;
      if (errBytes > maxErr) {
        fail(new Error('CHILD_STDERR_CAP_EXCEEDED'));
        return;
      }
      stderrChunks.push(Buffer.from(chunk));
    });
    child.on('error', (err) => fail(err instanceof Error ? err : new Error(String(err))));
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (aborted) {
        reject(new Error('CHILD_ABORTED'));
        return;
      }
      if (timedOut) {
        reject(new Error('CHILD_TIMEOUT'));
        return;
      }
      resolve({
        code: code ?? -1,
        stdout: Buffer.concat(stdoutChunks),
        stderr: Buffer.concat(stderrChunks),
      });
    });
  });
}

/** Event-loop heartbeat helper for tests: resolves true if timer fired during work. */
export async function eventLoopHeartbeatDuring(work: () => Promise<void>, intervalMs = 5): Promise<boolean> {
  let beats = 0;
  const id = setInterval(() => {
    beats += 1;
  }, intervalMs);
  try {
    await work();
  } finally {
    clearInterval(id);
  }
  return beats > 0;
}
