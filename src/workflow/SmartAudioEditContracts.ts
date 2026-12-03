import type { EditDecisionListSnapshot } from '../ai-engine/edit-decision/EditDecisionTypes';
import type {
  AudioRenderConfig,
  AudioRenderResult,
  ChunkedPcmSource,
} from '../audio-renderer/AudioRenderTypes';

export type TranscriptTimestampGranularity = 'WORD' | 'SEGMENT_ESTIMATED' | 'NONE';

export interface TranscriptToken {
  readonly tokenId: string;
  readonly rawText: string;
  readonly normalizedText: string;
  readonly startSample: number;
  readonly endSample: number;
  readonly startSec: number;
  readonly endSec: number;
  readonly confidence: number | null;
  readonly timestampGranularity: TranscriptTimestampGranularity;
}

export interface TranscriptDocument {
  readonly schemaVersion: 'avp.transcript.v1';
  readonly transcriptVersion: string;
  readonly sourceAudioId: string;
  readonly sourceAudioHash: string;
  readonly sampleRate: number;
  readonly totalSourceSamples: number;
  readonly language: 'fa' | 'en' | 'fa-en';
  readonly modelId: string;
  readonly modelVersion: string;
  readonly runtime: string;
  readonly rawText: string;
  readonly normalizedText: string;
  readonly tokens: readonly TranscriptToken[];
  readonly timestampGranularity: 'WORD' | 'SEGMENT' | 'TOKEN' | 'NONE';
  readonly realTimeFactor: number;
  readonly processingTimeMs: number;
  readonly offlineVerified: boolean;
  readonly createdAtMs: number;
}

export interface AudioSourceIdentity {
  readonly sourceId: string;
  readonly contentHash: string;
  readonly sampleRate: number;
  readonly channelCount: number;
  readonly totalSamples: number;
  readonly durationSeconds: number;
  readonly format: string;
}

export class Engine02AnalysisError extends Error {
  public readonly code: string;

  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = 'Engine02AnalysisError';
    this.code = code;
  }
}

export function validateAudioSourceIdentity(identity: AudioSourceIdentity): string[] {
  const errors: string[] = [];
  if (!identity || typeof identity.sourceId !== 'string' || !identity.sourceId.trim()) {
    errors.push('sourceId is required');
  }
  if (!identity || typeof identity.contentHash !== 'string' || !identity.contentHash.trim()) {
    errors.push('contentHash is required');
  }
  if (!Number.isFinite(identity.sampleRate) || identity.sampleRate <= 0) {
    errors.push('sampleRate must be a positive number');
  }
  if (!Number.isInteger(identity.channelCount) || identity.channelCount < 1) {
    errors.push('channelCount must be an integer >= 1');
  }
  if (!Number.isInteger(identity.totalSamples) || identity.totalSamples <= 0) {
    errors.push('totalSamples must be an integer > 0');
  }
  if (!Number.isFinite(identity.durationSeconds) || identity.durationSeconds < 0) {
    errors.push('durationSeconds must be finite and >= 0');
  }
  return errors;
}

export function validateEngine02Timestamp(params: {
  readonly startSec: number;
  readonly endSec: number;
  readonly durationSec?: number;
}): { readonly valid: boolean; readonly reason?: string } {
  const { startSec, endSec, durationSec } = params;
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec)) {
    return { valid: false, reason: 'Timestamps must be finite numbers.' };
  }
  if (startSec < 0 || endSec <= startSec) {
    return { valid: false, reason: 'Timestamp interval must satisfy 0 <= startSec < endSec.' };
  }
  if (typeof durationSec === 'number' && Number.isFinite(durationSec) && endSec > durationSec + 0.05) {
    return { valid: false, reason: 'endSec exceeds recording duration.' };
  }
  return { valid: true };
}

export interface ShahabAsrRuntimeMetrics {
  readonly modelId: string;
  readonly upstreamModelId: string;
  readonly runtime: string;
  readonly durationSec: number;
  readonly processingTimeMs: number;
  readonly realTimeFactor: number;
  readonly rssBeforeMb: number;
  readonly rssAfterMb: number;
  readonly peakRssMb: number;
  readonly tokenCount: number;
  readonly offlineVerified: boolean;
}

export interface ShahabTranscribeRequest {
  readonly sourceAudioId: string;
  readonly sourceAudioHash?: string;
  readonly languageHint?: 'fa' | 'en' | 'fa-en' | 'auto';
  readonly audioBytes?: Uint8Array;
  readonly audioFilePath?: string;
  readonly filename?: string;
  readonly sourceSampleRate?: number;
  readonly totalSourceSamples?: number;
  readonly maxChunkDurationSec?: number;
  readonly overlapSec?: number;
  readonly canonicalPcm16kMono?: Float32Array;
  readonly ownerId?: string;
  readonly projectId?: string;
  readonly numThreads?: number;
  readonly unloadAfterTranscribe?: boolean;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: {
    percent: number;
    stage?: string;
    message?: string;
    currentChunk?: number;
    totalChunks?: number;
    elapsedMs?: number;
    partialText?: string;
  }) => void;
}

export interface ShahabAsrEngine {
  transcribe(request: ShahabTranscribeRequest): Promise<{
    readonly transcript: TranscriptDocument;
    readonly metrics: ShahabAsrRuntimeMetrics;
  }>;
  unload(): { readonly unloaded: boolean; readonly rssMb: number };
}

export interface SmartEditPreviewRequest {
  readonly mode: 'ORIGINAL' | 'EDITED' | 'FULL';
  readonly source: ChunkedPcmSource;
  readonly edl: EditDecisionListSnapshot;
  readonly proposalId?: string | null;
  readonly encoding?: 'pcm16' | 'pcm24';
  readonly contextPaddingMs?: number;
  readonly crossfadeMs?: number;
  readonly snapshotId?: string;
  readonly snapshotDigest?: string;
  readonly abortSignal?: AbortSignal;
}

export interface SmartEditPreviewResult {
  readonly ok: boolean;
  readonly mode: 'ORIGINAL' | 'EDITED' | 'FULL';
  readonly proposalId: string | null;
  readonly sampleRate: number;
  readonly channelCount: number;
  readonly durationSec: number;
  readonly totalSamples: number;
  readonly wavBytes: Uint8Array;
  readonly windowStartSample: number;
  readonly windowEndSample: number;
  readonly appliedProposalIds: readonly string[];
  readonly failureReason?: string;
  readonly snapshotId?: string;
  readonly snapshotDigest?: string;
  readonly stale?: boolean;
}

export interface PrecisionAudioRenderer {
  renderFinalAudio(params: {
    readonly edl: EditDecisionListSnapshot;
    readonly source: ChunkedPcmSource;
    readonly config?: Partial<AudioRenderConfig>;
    readonly proposalIds?: readonly string[];
    readonly abortSignal?: AbortSignal;
    readonly wordDeletionSnapshotId?: string;
    readonly wordDeletionSnapshotDigest?: string;
    readonly onProgress?: (progress: {
      readonly percent: number | null;
      readonly operation: string;
    }) => void;
  }): Promise<AudioRenderResult>;
  generatePreview(request: SmartEditPreviewRequest): Promise<SmartEditPreviewResult>;
}
