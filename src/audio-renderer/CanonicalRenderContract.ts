import type { EditDecisionListSnapshot } from '../ai-engine/edit-decision/EditDecisionTypes';
import type { ChunkedPcmSource } from './ChunkedPcmSource';
import type {
  AudioRenderConfig,
  AudioRenderRequest,
  RenderExportContainer,
  RenderExportEncoding,
} from './AudioRenderTypes';
import { deterministicHexHash } from '../ai-engine/edit-decision/EditProvenance';
import { validateWordDeletionSnapshot } from '../engine/word-deletion/WordDeletionSnapshot';
import type { WordDeletionSnapshot } from '../engine/word-deletion/WordDeletionSnapshot';

export interface CanonicalRenderContract {
  readonly projectId: string;
  readonly sourceAssetId: string;
  readonly sourceRevision: string;
  readonly committedEditRevision: number;
  readonly snapshotId: string;
  readonly snapshotSchemaVersion: string;
  readonly snapshotDigest: string;
  readonly timelineRevision: number;
  readonly acousticQualityRevision: number;
  readonly edlVersion: number;
  readonly transcriptRevision: string;
  readonly sampleRate: number;
  readonly channelCount: number;
  readonly sourceTimebase: 'FLICKS_705600000';
  readonly renderingConfig: Readonly<AudioRenderConfig>;
  readonly outputEncoding: RenderExportEncoding;
  readonly outputContainer: RenderExportContainer;
  readonly cacheKey: string;
}

export type CanonicalRenderContractResult =
  | { readonly ok: true; readonly contract: CanonicalRenderContract }
  | { readonly ok: false; readonly error: 'INVALID_SOURCE' | 'INVALID_SNAPSHOT' | 'STALE_REVISION' | 'INVALID_CONFIG' | 'INVALID_TIMELINE'; readonly message: string };

function stableJson(value: unknown): string {
  if (value === null || value === undefined) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) =>
      `${JSON.stringify(key)}:${stableJson(record[key])}`,
    ).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function buildCanonicalRenderContract(params: {
  readonly projectId: string;
  readonly source: ChunkedPcmSource;
  readonly edl: EditDecisionListSnapshot;
  readonly snapshot: WordDeletionSnapshot;
  readonly committedEditRevision: number;
  readonly acousticQualityRevision: number;
  readonly config: AudioRenderConfig;
  readonly outputContainer?: RenderExportContainer;
  readonly activeRevision?: number;
}): CanonicalRenderContractResult {
  if (
    !params.projectId ||
    !params.source.sourceAudioId ||
    !params.source.sourceAudioHash ||
    params.source.sampleRate <= 0 ||
    params.source.channelCount < 1 ||
    params.source.totalSamples <= 0
  ) {
    return { ok: false, error: 'INVALID_SOURCE', message: 'Source identity or dimensions are invalid.' };
  }
  if (
    params.snapshot.projectId !== params.projectId ||
    params.snapshot.sourceAssetId !== params.source.sourceAudioId ||
    params.snapshot.sourceAudioHash !== params.source.sourceAudioHash
  ) {
    return { ok: false, error: 'INVALID_SOURCE', message: 'Snapshot source identity mismatch.' };
  }
  try {
    validateWordDeletionSnapshot(params.snapshot, {
      sourceAudioHash: params.source.sourceAudioHash,
      transcriptRevision: params.edl.transcriptVersion,
      timelineRevision: params.snapshot.timelineRevision,
    });
  } catch {
    return { ok: false, error: 'INVALID_SNAPSHOT', message: 'Snapshot schema or integrity validation failed.' };
  }
  if (
    params.snapshot.deletionDecisionRevision !== params.committedEditRevision ||
    (params.activeRevision !== undefined &&
      params.snapshot.timelineRevision !== params.activeRevision)
  ) {
    return { ok: false, error: 'STALE_REVISION', message: 'Snapshot revision is stale.' };
  }
  if (!params.config.encoding) {
    return { ok: false, error: 'INVALID_CONFIG', message: 'Render encoding is required.' };
  }
  if (
    params.snapshot.transcriptRevision !== params.edl.transcriptVersion ||
    params.snapshot.timelineRevision !== params.snapshot.effectiveProjection.timelineRevision
  ) {
    return { ok: false, error: 'INVALID_TIMELINE', message: 'Snapshot timeline or transcript mismatch.' };
  }

  const outputContainer = params.outputContainer ??
    (params.config.container ?? 'wav');
  const base = {
    projectId: params.projectId,
    sourceAssetId: params.source.sourceAudioId,
    sourceRevision: params.source.sourceAudioHash,
    committedEditRevision: params.committedEditRevision,
    snapshotId: params.snapshot.snapshotId,
    snapshotSchemaVersion: params.snapshot.schemaVersion ?? 'wds.v1',
    snapshotDigest: params.snapshot.integrityDigest,
    timelineRevision: params.snapshot.timelineRevision,
    acousticQualityRevision: params.acousticQualityRevision,
    edlVersion: params.edl.edlVersion,
    transcriptRevision: params.edl.transcriptVersion,
    sampleRate: params.source.sampleRate,
    channelCount: params.source.channelCount,
    sourceTimebase: 'FLICKS_705600000' as const,
    renderingConfig: Object.freeze({ ...params.config }),
    outputEncoding: params.config.encoding,
    outputContainer,
  };
  const cacheKey = `render_${deterministicHexHash(stableJson(base))}`;
  return {
    ok: true,
    contract: Object.freeze({ ...base, cacheKey }),
  };
}

export function applyCanonicalContractToRenderRequest(params: {
  readonly contract: CanonicalRenderContract;
  readonly edl: EditDecisionListSnapshot;
  readonly source: ChunkedPcmSource;
  readonly request: Omit<AudioRenderRequest,
    'edl' | 'source' | 'expectedSourceAudioHash' | 'expectedTranscriptVersion' | 'expectedEdlVersion' | 'config'
  >;
}): AudioRenderRequest {
  return Object.freeze({
    ...params.request,
    edl: params.edl,
    source: params.source,
    expectedSourceAudioHash: params.contract.sourceRevision,
    expectedTranscriptVersion: params.contract.transcriptRevision,
    expectedEdlVersion: params.contract.edlVersion,
    config: params.contract.renderingConfig,
    wordDeletionSnapshotId: params.contract.snapshotId,
    wordDeletionSnapshotDigest: params.contract.snapshotDigest,
  });
}
