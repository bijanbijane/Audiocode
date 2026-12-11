import { spawn } from 'node:child_process';
import fs from 'node:fs';

const MAX_STDOUT_STDERR_BYTES = 256 * 1024;

/**
 * AC-07-005: async FFmpeg child process with AbortSignal kill, timeout, and bounded stdio.
 */
export async function runFfmpegAsync(params: {
  readonly args: readonly string[];
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly ffmpegBinary?: string;
}): Promise<{ readonly code: number; readonly stderr: string }> {
  if (params.signal?.aborted) {
    throw new Error('TRANSCRIPTION_CANCELLED');
  }
  const bin = params.ffmpegBinary ?? 'ffmpeg';
  const timeoutMs = Math.max(1_000, params.timeoutMs ?? 60_000);

  return await new Promise((resolve, reject) => {
    const child = spawn(bin, [...params.args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    });

    let stderr = '';
    let stdoutBytes = 0;
    let settled = false;
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      finish(new Error(`FFMPEG_TIMEOUT_AFTER_${timeoutMs}MS`));
    }, timeoutMs);

    const onAbort = () => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      finish(new Error('TRANSCRIPTION_CANCELLED'));
    };
    params.signal?.addEventListener('abort', onAbort, { once: true });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_STDOUT_STDERR_BYTES) {
        stderr += chunk.toString('utf8').slice(0, MAX_STDOUT_STDERR_BYTES - stderr.length);
      }
    });
    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.byteLength;
      if (stdoutBytes > MAX_STDOUT_STDERR_BYTES) {
        try {
          child.kill('SIGKILL');
        } catch {
          /* ignore */
        }
        finish(new Error('FFMPEG_STDOUT_OVERFLOW'));
      }
    });

    const finish = (err?: Error, code = 1) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      params.signal?.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve({ code, stderr });
    };

    child.on('error', (err) => finish(err));
    child.on('close', (code) => {
      if (code === 0) finish(undefined, 0);
      else finish(new Error(`FFMPEG_EXIT_${code ?? 'null'}: ${stderr.slice(0, 400)}`), code ?? 1);
    });
  });
}

export async function decodeContainerToWavAsync(params: {
  readonly sourceFilePath: string;
  readonly decodedWavPath: string;
  readonly sampleRateHz: number;
  readonly channels: number;
  readonly maxDurationSec: number;
  readonly maxBytes: number;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}): Promise<void> {
  try {
    await runFfmpegAsync({
      signal: params.signal,
      timeoutMs: params.timeoutMs ?? 60_000,
      args: [
        '-y',
        '-v',
        'error',
        '-i',
        params.sourceFilePath,
        '-vn',
        '-t',
        String(params.maxDurationSec),
        '-fs',
        String(params.maxBytes),
        '-acodec',
        'pcm_s16le',
        '-ar',
        String(params.sampleRateHz),
        '-ac',
        String(Math.max(1, Math.min(8, params.channels))),
        '-f',
        'wav',
        params.decodedWavPath,
      ],
    });
  } catch (err) {
    try {
      fs.unlinkSync(params.decodedWavPath);
    } catch {
      /* ignore */
    }
    throw err;
  }
}
