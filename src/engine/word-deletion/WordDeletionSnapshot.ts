import { deterministicHexHash } from '../../ai-engine/edit-decision/EditProvenance';
import type {
  WordDeletionDecision,
  WordDeletionProjection,
  WordDeletionQualityAssessment,
} from './WordDeletionTypes';

export interface WordDeletionSnapshot {
  readonly schemaVersion?: string;
  readonly snapshotId: string;
  readonly projectId: string;
  readonly sourceAssetId: string;
  readonly sourceAudioHash: string;
  readonly transcriptRevision: string;
  readonly timelineRevision: number;
  readonly deletionDecisionRevision: number;
  readonly restorationHistoryRevision: number;
  readonly decisions: readonly WordDeletionDecision[];
  readonly effectiveProjection: WordDeletionProjection;
  readonly qualityAssessments: readonly WordDeletionQualityAssessment[];
  readonly qualityAssessmentRevision: number;
  readonly createdAtMs: number;
  readonly integrityDigest: string;
}

export function computeWordDeletionSnapshotDigest(
  snapshot: Omit<WordDeletionSnapshot, 'integrityDigest'>,
): string {
  return deterministicHexHash(
    JSON.stringify({
      snapshotId: snapshot.snapshotId,
      projectId: snapshot.projectId,
      sourceAssetId: snapshot.sourceAssetId,
      sourceAudioHash: snapshot.sourceAudioHash,
      transcriptRevision: snapshot.transcriptRevision,
      timelineRevision: snapshot.timelineRevision,
      deletionDecisionRevision: snapshot.deletionDecisionRevision,
      restorationHistoryRevision: snapshot.restorationHistoryRevision,
      decisions: snapshot.decisions,
      effectiveProjection: snapshot.effectiveProjection,
      qualityAssessments: snapshot.qualityAssessments,
      qualityAssessmentRevision: snapshot.qualityAssessmentRevision,
    }),
  );
}

export function createWordDeletionSnapshot(params: {
  readonly projectId: string;
  readonly sourceAssetId: string;
  readonly sourceAudioHash: string;
  readonly transcriptRevision: string;
  readonly timelineRevision: number;
  readonly deletionDecisionRevision: number;
  readonly restorationHistoryRevision: number;
  readonly decisions: readonly WordDeletionDecision[];
  readonly projection: WordDeletionProjection;
  readonly qualityAssessments?: readonly WordDeletionQualityAssessment[];
  readonly qualityAssessmentRevision?: number;
  readonly createdAtMs?: number;
}): WordDeletionSnapshot {
  const createdAtMs = params.createdAtMs ?? Date.now();
  const baseIdSeed = `${params.projectId}:${params.sourceAssetId}:${params.timelineRevision}:${params.deletionDecisionRevision}:${params.restorationHistoryRevision}`;
  const base: Omit<WordDeletionSnapshot, 'integrityDigest'> = {
    snapshotId: `wds_${deterministicHexHash(baseIdSeed).slice(0, 16)}`,
    projectId: params.projectId,
    sourceAssetId: params.sourceAssetId,
    sourceAudioHash: params.sourceAudioHash,
    transcriptRevision: params.transcriptRevision,
    timelineRevision: params.timelineRevision,
    deletionDecisionRevision: params.deletionDecisionRevision,
    restorationHistoryRevision: params.restorationHistoryRevision,
    decisions: [...params.decisions],
    effectiveProjection: params.projection,
    qualityAssessments: params.qualityAssessments ? [...params.qualityAssessments] : [],
    qualityAssessmentRevision: params.qualityAssessmentRevision ?? 0,
    createdAtMs,
  };
  return {
    ...base,
    integrityDigest: computeWordDeletionSnapshotDigest(base),
  };
}

export function validateWordDeletionSnapshot(
  snapshot: WordDeletionSnapshot,
  expected?: {
    readonly projectId?: string;
    readonly sourceAssetId?: string;
    readonly sourceAudioHash?: string;
    readonly transcriptRevision?: string;
    readonly timelineRevision?: number;
  },
): { readonly ok: true } {
  if (!snapshot || typeof snapshot !== 'object') {
    throw new Error('Snapshot is null or invalid.');
  }
  if (expected?.projectId && snapshot.projectId !== expected.projectId) {
    throw new Error('Snapshot projectId mismatch.');
  }
  if (expected?.sourceAssetId && snapshot.sourceAssetId !== expected.sourceAssetId) {
    throw new Error('Snapshot sourceAssetId mismatch.');
  }
  if (expected?.sourceAudioHash && snapshot.sourceAudioHash !== expected.sourceAudioHash) {
    throw new Error('Snapshot sourceAudioHash mismatch.');
  }
  if (expected?.transcriptRevision && snapshot.transcriptRevision !== expected.transcriptRevision) {
    throw new Error('Snapshot transcriptRevision mismatch.');
  }
  if (
    expected?.timelineRevision !== undefined &&
    snapshot.timelineRevision !== expected.timelineRevision
  ) {
    throw new Error('Snapshot timelineRevision mismatch.');
  }
  const { integrityDigest: actualDigest, ...rest } = snapshot;
  const computed = computeWordDeletionSnapshotDigest(rest);
  if (!actualDigest || computed !== actualDigest) {
    throw new Error('Snapshot integrityDigest mismatch.');
  }
  return { ok: true };
}
