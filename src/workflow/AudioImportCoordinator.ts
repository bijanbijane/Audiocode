import type { AudioAsset, Track } from '../contracts/v1_2';
import type { LoadedStudioProject } from '../engine/audioFixtures';
import { buildPeakPyramid } from '../engine/peakPyramid';
import { buildHonestAcousticSpeechSegments } from '../engine/persianAsrTranscriber';
import { resampleTo16kMono } from '../engine/resampler';
import type {
  StorageBrokerClient,
  StorageBrokerTelemetry,
} from '../engine/storageBroker';
import { IngestAbortedError, IngestTransactionError } from '../engine/streamingIngest';
import { secondsToFlicks } from '../engine/timebase';
import type { MemoryBudgetManager } from '../runtime/memory/MemoryBudgetManager';
import { sha256Blob } from '../utils/StreamingSha256';

export class AudioImportCoordinatorError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'AudioImportCoordinatorError';
    this.code = code;
  }
}

export interface AudioImportOptions {
  readonly broker?: StorageBrokerClient | null;
  readonly brokerReady?: Promise<StorageBrokerTelemetry> | null;
  readonly memoryBudgetManager?: MemoryBudgetManager;
  readonly retainActivePcmMirror?: boolean;
  readonly abortSignal?: AbortSignal;
  readonly onProgress?: (progress: {
    readonly phase: 'decoding' | 'persisting' | 'ready';
    readonly percent: number;
  }) => void;
}

function decodePcmWavFallback(bytes: Uint8Array): { sampleRate: number; pcm: Float32Array } | null {
  if (bytes.byteLength < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const wave = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  if (riff !== 'RIFF' || wave !== 'WAVE') return null;

  let offset = 12;
  let audioFormat = 1;
  let channels = 1;
  let sampleRate = 48000;
  let bitsPerSample = 16;
  let dataStart = -1;
  let dataSize = 0;

  while (offset + 8 <= bytes.byteLength) {
    const id = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3],
    );
    const size = view.getUint32(offset + 4, true);
    const chunkStart = offset + 8;
    if (chunkStart + size > bytes.byteLength && id !== 'data') break;
    if (id === 'fmt ' && size >= 16) {
      audioFormat = view.getUint16(chunkStart, true);
      channels = Math.max(1, view.getUint16(chunkStart + 2, true));
      sampleRate = view.getUint32(chunkStart + 4, true) || 48000;
      bitsPerSample = view.getUint16(chunkStart + 14, true);
    } else if (id === 'data') {
      dataStart = chunkStart;
      dataSize = Math.min(size, bytes.byteLength - chunkStart);
      break;
    }
    offset = chunkStart + size + (size % 2);
  }

  if (dataStart < 0 || dataSize <= 0) return null;
  const bytesPerSample = Math.max(1, Math.floor(bitsPerSample / 8));
  const frameSize = channels * bytesPerSample;
  const frameCount = Math.floor(dataSize / frameSize);
  const out = new Float32Array(frameCount);

  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    for (let ch = 0; ch < channels; ch++) {
      const pos = dataStart + i * frameSize + ch * bytesPerSample;
      let s = 0;
      if (audioFormat === 3 && bitsPerSample === 32 && pos + 4 <= bytes.byteLength) {
        s = view.getFloat32(pos, true);
      } else if (bitsPerSample === 16 && pos + 2 <= bytes.byteLength) {
        s = view.getInt16(pos, true) / 32768;
      } else if (bitsPerSample === 24 && pos + 3 <= bytes.byteLength) {
        const b0 = bytes[pos];
        const b1 = bytes[pos + 1];
        const b2 = bytes[pos + 2];
        const raw = b0 | (b1 << 8) | (b2 << 16);
        const signed = raw & 0x800000 ? raw | ~0xffffff : raw;
        s = signed / 8388608;
      } else if (bitsPerSample === 32 && pos + 4 <= bytes.byteLength) {
        s = view.getInt32(pos, true) / 2147483648;
      } else if (bitsPerSample === 8) {
        s = (bytes[pos] - 128) / 128;
      }
      sum += s;
    }
    out[i] = sum / channels;
  }

  return { sampleRate, pcm: out };
}

async function decodeFileToMonoPcm(
  file: File,
): Promise<{ sampleRate: number; pcm: Float32Array; container: string }> {
  const ext = (file.name.split('.').pop() || 'wav').toLowerCase();
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  const wavNative = decodePcmWavFallback(bytes);
  if (wavNative) {
    return { ...wavNative, container: ext === 'wav' ? 'wav' : ext };
  }

  const AudioCtx =
    typeof window !== 'undefined'
      ? (window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext)
      : undefined;

  if (!AudioCtx) {
    throw new AudioImportCoordinatorError(
      'DECODE_UNAVAILABLE',
      'AudioContext decoding is unavailable and file is not a valid uncompressed WAV.',
    );
  }

  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(buffer.slice(0));
    const channels = decoded.numberOfChannels;
    const len = decoded.length;
    const mono = new Float32Array(len);
    for (let ch = 0; ch < channels; ch++) {
      const chData = decoded.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        mono[i] += chData[i] / channels;
      }
    }
    return {
      sampleRate: decoded.sampleRate || 48000,
      pcm: mono,
      container: ext || 'audio',
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

export async function importAudioProject(
  file: File,
  options: AudioImportOptions = {},
): Promise<LoadedStudioProject> {
  if (options.abortSignal?.aborted) {
    throw new IngestAbortedError('Audio import aborted before start.');
  }

  options.onProgress?.({ phase: 'decoding', percent: 15 });
  const contentHash = await sha256Blob(file);

  if (options.abortSignal?.aborted) {
    throw new IngestAbortedError('Audio import aborted during hashing.');
  }

  const decoded = await decodeFileToMonoPcm(file);
  if (options.abortSignal?.aborted) {
    throw new IngestAbortedError('Audio import aborted after decoding.');
  }

  const assetId = `asset_${contentHash.slice(0, 12)}`;
  const trackId = 'track-host';
  const durationSec = decoded.pcm.length / Math.max(1, decoded.sampleRate);
  const durationFlicks = secondsToFlicks(durationSec);

  let reservationLease: { dispose: () => void } | undefined;
  if (options.memoryBudgetManager && options.retainActivePcmMirror !== false) {
    const lease = options.memoryBudgetManager.reserve({
      owner: `import:${assetId}`,
      category: 'decoded-audio',
      bytes: decoded.pcm.byteLength,
      protectedUserData: true,
      priority: 'protected',
    });
    reservationLease = {
      dispose: () => {
        options.memoryBudgetManager?.release(lease);
      },
    };
  }

  let storageBackend: 'opfs' | 'idb' | 'memory' = 'memory';
  if (options.brokerReady) {
    try {
      const telemetry = await options.brokerReady;
      storageBackend = telemetry.activeBackend ?? 'memory';
    } catch {
      storageBackend = 'memory';
    }
  }

  options.onProgress?.({ phase: 'persisting', percent: 60 });
  if (options.broker && !options.broker.isDisposed()) {
    try {
      await options.broker.writeAssetStream(assetId, file, {
        abortSignal: options.abortSignal,
        onProgress: (p) => {
          options.onProgress?.({
            phase: 'persisting',
            percent: Math.min(95, Math.max(60, Math.round(60 + p.percent * 0.35))),
          });
        },
      });
      storageBackend = options.broker.getTelemetry().activeBackend ?? 'memory';
    } catch (err) {
      reservationLease?.dispose();
      if (err instanceof IngestAbortedError) throw err;
      throw new IngestTransactionError(
        'STORAGE_BROKER_WRITE_FAILED',
        err instanceof Error ? err.message : 'Failed to persist audio asset stream.',
      );
    }
  }

  const peakPyramid = buildPeakPyramid(decoded.pcm, decoded.sampleRate);
  const resamplerResult = resampleTo16kMono(decoded.pcm, decoded.sampleRate);
  const normalizedContainer: AudioAsset['container'] =
    decoded.container === 'mp3' ||
    decoded.container === 'ogg' ||
    decoded.container === 'webm' ||
    decoded.container === 'synthetic-pcm'
      ? decoded.container
      : 'wav';

  const asset: AudioAsset = {
    id: assetId,
    name: file.name,
    container: normalizedContainer,
    codec: normalizedContainer === 'wav' ? 'pcm_f32le' : normalizedContainer,
    contentHash,
    partialFingerprint: contentHash.slice(0, 16),
    contentVersion: 1,
    fileSizeBytes: file.size,
    nativeSampleRate: decoded.sampleRate,
    sourceChannelCount: 1,
    channelLayout: 'mono',
    exactSampleCount: decoded.pcm.length,
    durationFlicks,
    importTimestamp: Date.now(),
    validationStatus: 'verified',
    seekTable: [],
    storageLifecycle: 'ready',
    storageBackend,
    peakPyramid,
    acousticProfile: {
      assetId,
      noiseFloorDbfs: -48,
      roomToneRms: 0.003,
      roomToneSample: decoded.pcm.slice(0, Math.min(decoded.sampleRate, decoded.pcm.length)),
      sampleRate: decoded.sampleRate,
    },
  };

  const track: Track = {
    id: trackId,
    name: 'گوینده اصلی',
    speakerLabel: 'گوینده ۱',
    syncGroupId: null,
    muted: false,
    solo: false,
    gainDb: 0,
    pan: 0,
    clips: [
      {
        id: `clip_${assetId}`,
        trackId,
        assetId,
        kind: 'speech',
        timelineRange: {
          startFlicks: 0,
          endFlicks: durationFlicks,
        },
        sourceStartFlicks: 0,
        fadeInMs: 5,
        fadeOutMs: 5,
        gainDb: 0,
        muted: false,
      },
    ],
  };

  const tokens = buildHonestAcousticSpeechSegments(
    decoded.pcm,
    decoded.sampleRate,
    trackId,
    'گوینده ۱',
  );

  options.onProgress?.({ phase: 'ready', percent: 100 });

  return {
    projectName: file.name.replace(/\.[^.]+$/, '') || 'پروژه بدون نام',
    sampleRate: decoded.sampleRate,
    assets: { [assetId]: asset },
    pcmSources:
      options.retainActivePcmMirror === false ? {} : { [assetId]: decoded.pcm },
    tracks: [track],
    tokens,
    recommendations: [],
    resamplerStats: {
      inputSampleRate: decoded.sampleRate,
      outputSampleRate: resamplerResult.sampleRate,
      cutoffHz: resamplerResult.cutoffHz,
      filterTaps: resamplerResult.filterTaps,
      aliasingAttenuationDb: resamplerResult.aliasingAttenuationDb,
      downsampledLength: resamplerResult.pcm16k.length,
    },
    runtimeResourceLease: reservationLease,
  };
}
