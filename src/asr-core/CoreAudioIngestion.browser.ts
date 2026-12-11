/**
 * Browser/Cloudflare stub for CoreAudioIngestion.
 *
 * The real module imports Node child_process and fs/os for FFmpeg decode. Vite
 * externalizes those for the client bundle; evaluating the real module whitescreens
 * the SPA before React mounts. Cloudflare + local Vite alias to this file via
 * vite.config.ts (same pattern as SafeModelSupplyChain.browser).
 */

import type {
  AudioContainerFormat,
  CoreAudioIngestResult,
  StereoChannelInspection,
} from './CoreAsrContracts';

export type CoreAudioIngestionBrowserErrorCode = 'BROWSER_RUNTIME_UNSUPPORTED';

export class CoreAudioIngestionBrowserError extends Error {
  public readonly code: CoreAudioIngestionBrowserErrorCode = 'BROWSER_RUNTIME_UNSUPPORTED';

  constructor(operation: string) {
    super(
      `BROWSER_RUNTIME_UNSUPPORTED: ${operation} is Node/companion-only and is unavailable in the browser Cloudflare build.`,
    );
    this.name = 'CoreAudioIngestionBrowserError';
  }
}

function unsupported(operation: string): never {
  throw new CoreAudioIngestionBrowserError(operation);
}

export function detectAudioContainerFormat(_bytes: Buffer, _filename = ''): AudioContainerFormat {
  return unsupported('detectAudioContainerFormat');
}

export function isFfmpegAvailable(): boolean {
  return false;
}

export function probeAudioStreamInfo(_filePath: string): {
  durationSec: number;
  sampleRate: number;
  channels: number;
  codec: string;
} {
  return unsupported('probeAudioStreamInfo');
}

export function inspectAndDownmixChannels(_channels: readonly Float32Array[]): {
  mono: Float32Array;
  inspection: StereoChannelInspection;
} {
  return unsupported('inspectAndDownmixChannels');
}

export function float32ToPcm16Buffer(_samples: Float32Array): Buffer {
  return unsupported('float32ToPcm16Buffer');
}

export function pcm16BufferToFloat32(_buf: Buffer): Float32Array {
  return unsupported('pcm16BufferToFloat32');
}

export function computeSignalHealth(
  _samples: Float32Array,
): CoreAudioIngestResult['signalHealth'] {
  return unsupported('computeSignalHealth');
}

export function ingestAudioBufferToCanonical16kMono(_params: {
  readonly bytes: Buffer;
  readonly filename?: string;
  readonly rawPcm16Hint?: boolean;
}): CoreAudioIngestResult {
  return unsupported('ingestAudioBufferToCanonical16kMono');
}

export async function ingestAudioBufferToCanonical16kMonoAsync(_params: {
  readonly bytes: Buffer;
  readonly filename?: string;
  readonly rawPcm16Hint?: boolean;
}): Promise<CoreAudioIngestResult> {
  return unsupported('ingestAudioBufferToCanonical16kMonoAsync');
}

export function encodeFloat32ToContainerWithFfmpeg(
  _samples: Float32Array,
  _sampleRate: number,
  _format: string,
): Buffer {
  return unsupported('encodeFloat32ToContainerWithFfmpeg');
}

export function cleanupOrphanedCoreIngestionTempFiles(_options?: {
  readonly maxAgeMs?: number;
}): number {
  return 0;
}
