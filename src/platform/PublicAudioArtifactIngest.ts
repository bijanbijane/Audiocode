import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { ingestAudioBufferToCanonical16kMonoAsync } from '../asr-core/CoreAudioIngestion';

export type PublicAudioIngestErrorCode =
  | 'EMPTY_AUDIO_BODY'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'AUDIO_DURATION_EXCEEDED'
  | 'AUDIO_DECODE_FAILED'
  | 'PROVIDER_UNAVAILABLE'
  | 'REQUEST_ABORTED';

export class PublicAudioIngestError extends Error {
  public readonly code: PublicAudioIngestErrorCode;
  public readonly httpStatus: number;

  constructor(code: PublicAudioIngestErrorCode, message: string, httpStatus: number) {
    super(message);
    this.name = 'PublicAudioIngestError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface PublicAudioArtifact {
  readonly audioSha256: string;
  readonly mimeType: string;
  readonly byteSize: number;
  readonly sampleRate16k: 16000;
  readonly totalSamples16k: number;
  readonly durationMs: number;
  readonly durationSec: number;
  readonly pcm16kMono: Float32Array;
  readonly tempFilePath: string | null;
  dispose(): Promise<void>;
}

const DEFAULT_MAX_UPLOAD_BYTES = 64 * 1024 * 1024;
const ALLOWED_AUDIO_MIME_PREFIXES = [
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/flac',
  'audio/webm',
  'audio/mp4',
  'audio/aac',
  'audio/x-m4a',
  'application/octet-stream',
];

function mimeToExt(contentType: string): string {
  const ct = contentType.split(';')[0].trim().toLowerCase();
  if (ct.includes('wav')) return '.wav';
  if (ct.includes('mpeg') || ct.includes('mp3')) return '.mp3';
  if (ct.includes('ogg')) return '.ogg';
  if (ct.includes('flac')) return '.flac';
  if (ct.includes('webm')) return '.webm';
  if (ct.includes('mp4') || ct.includes('m4a') || ct.includes('aac')) return '.m4a';
  return '.bin';
}

export async function ingestPublicAudioStream(params: {
  readonly audioStream: Readable;
  readonly contentType: string | undefined;
  readonly contentLengthHeader?: string | number;
  readonly maxUploadBytes?: number;
  readonly maxDurationSeconds?: number;
  readonly ffmpegBinaryPath?: string;
  readonly decodeTimeoutMs?: number;
  readonly abortSignal?: AbortSignal;
}): Promise<PublicAudioArtifact> {
  const maxBytes = Math.max(1024, params.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES);
  const rawCt = (params.contentType ?? '').split(';')[0].trim().toLowerCase();
  if (!rawCt || !ALLOWED_AUDIO_MIME_PREFIXES.some((prefix) => rawCt === prefix)) {
    params.audioStream.resume();
    throw new PublicAudioIngestError(
      'UNSUPPORTED_MEDIA_TYPE',
      `Unsupported or missing Content-Type "${params.contentType ?? ''}". Expected streamed binary audio.`,
      415,
    );
  }

  if (params.contentLengthHeader !== undefined) {
    const parsedLen = Number(params.contentLengthHeader);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      params.audioStream.resume();
      throw new PublicAudioIngestError(
        'PAYLOAD_TOO_LARGE',
        `Content-Length ${parsedLen} exceeds maximum upload size (${maxBytes} bytes).`,
        413,
      );
    }
  }

  if (params.abortSignal?.aborted) {
    params.audioStream.resume();
    throw new PublicAudioIngestError('REQUEST_ABORTED', 'Audio upload aborted before read.', 499);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-pub-ingest-'));
  const tmpFile = path.join(tmpDir, `upload${mimeToExt(rawCt)}`);

  let cleaned = false;
  const dispose = async () => {
    if (cleaned) return;
    cleaned = true;
    try {
      await fs.promises.rm(tmpDir, { recursive: true, force: true });
    } catch {
      // Best-effort temp cleanup
    }
  };

  try {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const hash = crypto.createHash('sha256');

    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        params.audioStream.destroy();
        reject(new PublicAudioIngestError('REQUEST_ABORTED', 'Audio stream aborted by caller.', 499));
      };
      params.abortSignal?.addEventListener('abort', onAbort, { once: true });

      params.audioStream.on('data', (chunk: Buffer | Uint8Array | string) => {
        const buf = typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk);
        totalBytes += buf.byteLength;
        if (totalBytes > maxBytes) {
          params.audioStream.destroy();
          reject(
            new PublicAudioIngestError(
              'PAYLOAD_TOO_LARGE',
              `Streamed audio exceeds maximum upload size (${maxBytes} bytes).`,
              413,
            ),
          );
          return;
        }
        hash.update(buf);
        chunks.push(buf);
      });

      params.audioStream.once('end', () => {
        params.abortSignal?.removeEventListener('abort', onAbort);
        resolve();
      });

      params.audioStream.once('error', (err) => {
        params.abortSignal?.removeEventListener('abort', onAbort);
        reject(
          err instanceof PublicAudioIngestError
            ? err
            : new PublicAudioIngestError(
                'AUDIO_DECODE_FAILED',
                `Audio stream error: ${err instanceof Error ? err.message : String(err)}`,
                400,
              ),
        );
      });
    });

    if (totalBytes === 0) {
      throw new PublicAudioIngestError('EMPTY_AUDIO_BODY', 'Audio stream body is empty.', 400);
    }

    const rawBytes = Buffer.concat(chunks, totalBytes);
    await fs.promises.writeFile(tmpFile, rawBytes);
    const audioSha256 = hash.digest('hex');

    if (params.ffmpegBinaryPath) {
      process.env.FFMPEG_BINARY_PATH = params.ffmpegBinaryPath;
    }

    let decoded;
    try {
      decoded = await ingestAudioBufferToCanonical16kMonoAsync({
        filename: path.basename(tmpFile),
        rawBytes,
        timeoutMs: params.decodeTimeoutMs,
        signal: params.abortSignal,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('AUDIO_INGEST_CANCELLED')) {
        throw new PublicAudioIngestError('REQUEST_ABORTED', msg, 499);
      }
      if (msg.toLowerCase().includes('enoent') || msg.toLowerCase().includes('ffmpeg')) {
        throw new PublicAudioIngestError('AUDIO_DECODE_FAILED', msg, 422);
      }
      throw new PublicAudioIngestError('AUDIO_DECODE_FAILED', msg, 422);
    }

    if (
      params.maxDurationSeconds !== undefined &&
      decoded.durationSec > params.maxDurationSeconds
    ) {
      throw new PublicAudioIngestError(
        'AUDIO_DURATION_EXCEEDED',
        `Audio duration (${decoded.durationSec.toFixed(2)}s) exceeds limit (${params.maxDurationSeconds}s).`,
        413,
      );
    }

    const totalSamples16k = decoded.canonicalFloat32.length;
    const durationMs = Math.max(1, Math.round((totalSamples16k / 16000) * 1000));

    return {
      audioSha256,
      mimeType: rawCt,
      byteSize: totalBytes,
      sampleRate16k: 16000,
      totalSamples16k,
      durationMs,
      durationSec: Number((durationMs / 1000).toFixed(3)),
      pcm16kMono: decoded.canonicalFloat32,
      tempFilePath: tmpFile,
      dispose,
    };
  } catch (err) {
    await dispose();
    throw err;
  }
}
