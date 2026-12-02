import { deterministicHexHash } from '../../ai-engine/edit-decision/EditProvenance';
import type {
  WordDeletionDecision,
  WordDeletionVirtualProjection,
  WordDeletionQualityAssessment,
} from './WordDeletionTypes';
import { WORD_DELETION_SCHEMA_VERSION, WordDeletionDomainError } from './WordDeletionTypes';

export interface WordDeletionSnapshot {
  readonly snapshotId: string;
  readonly schemaVersion: typeof WORD_DELETION_SCHEMA_VERSION;
  readonly projectId: string;
  readonly sourceAssetId: string;
  readonly sourceAudioHash: string;
  readonly transcriptRevision: string;
  readonly timelineRevision: number;
  readonly deletionDecisionRevision: number;
  readonly activeDeletionDecisions: readonly WordDeletionDecision[];
  readonly restorationHistoryRevision: number;
  readonly effectiveProjection: WordDeletionVirtualProjection;
  readonly qualityAssessments: readonly WordDeletionQualityAssessment[];
  readonly qualityAssessmentRevision: number;
  readonly createdAtMs: number;
  readonly integrityDigest: string;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const child = (value as Record<string, unknown>)[key];
      if (child !== undefined) result[key] = canonicalize(child);
    }
    return result;
  }
  return value;
}

export function serializeWordDeletionSnapshot(
  snapshot: Omit<WordDeletionSnapshot, 'integrityDigest'>,
): string {
  return JSON.stringify(canonicalize(snapshot), null, 2);
}

export function createWordDeletionSnapshot(params: {
  projectId: string;
  sourceAssetId: string;
  sourceAudioHash: string;
  transcriptRevision: string;
  timelineRevision: number;
  deletionDecisionRevision: number;
  restorationHistoryRevision: number;
  decisions: readonly WordDeletionDecision[];
  projection: WordDeletionVirtualProjection;
  qualityAssessments: readonly WordDeletionQualityAssessment[];
  qualityAssessmentRevision: number;
  createdAtMs: number;
}): WordDeletionSnapshot {
  const activeDeletionDecisions = params.decisions
    .filter((decision) => decision.state === 'ACTIVE')
    .slice()
    .sort((a, b) => a.decisionId.localeCompare(b.decisionId));

  const snapshotBase = {
    snapshotId: '',
    schemaVersion: WORD_DELETION_SCHEMA_VERSION,
    projectId: params.projectId,
    sourceAssetId: params.sourceAssetId,
    sourceAudioHash: params.sourceAudioHash,
    transcriptRevision: params.transcriptRevision,
    timelineRevision: params.timelineRevision,
    deletionDecisionRevision: params.deletionDecisionRevision,
    activeDeletionDecisions: Object.freeze(activeDeletionDecisions),
    restorationHistoryRevision: params.restorationHistoryRevision,
    effectiveProjection: params.projection,
    qualityAssessments: Object.freeze([...params.qualityAssessments]),
    qualityAssessmentRevision: params.qualityAssessmentRevision,
    createdAtMs: params.createdAtMs,
  };
  const snapshotIdDigest = deterministicHexHash(JSON.stringify(canonicalize(snapshotBase)));
  const snapshot = {
    ...snapshotBase,
    snapshotId: `wds_${snapshotIdDigest}`,
  };
  const integrityDigest = deterministicHexHash(JSON.stringify(canonicalize(snapshot)));
  const result = { ...snapshot, integrityDigest };
  return deepFreezeWordDeletionSnapshot(result);
}

export function deepFreezeWordDeletionSnapshot<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    deepFreezeWordDeletionSnapshot((value as Record<string, unknown>)[key]);
  }
  return value;
}

export function validateWordDeletionSnapshot(
  snapshot: unknown,
  current?: {
    sourceAudioHash?: string;
    transcriptRevision?: string;
    timelineRevision?: number;
  },
): snapshot is WordDeletionSnapshot {
  if (!snapshot || typeof snapshot !== 'object') {
    throw new WordDeletionDomainError('CORRUPT_RECORD', 'Snapshot is not an object.');
  }
  const candidate = snapshot as Partial<WordDeletionSnapshot>;
  if (candidate.schemaVersion !== WORD_DELETION_SCHEMA_VERSION) {
    throw new WordDeletionDomainError('SNAPSHOT_SCHEMA', 'Unsupported snapshot schema.');
  }
  if (
    typeof candidate.integrityDigest !== 'string' ||
    candidate.integrityDigest.length !== 64
  ) {
    throw new WordDeletionDomainError('SNAPSHOT_DIGEST', 'Snapshot digest is missing or invalid.');
  }
  const { integrityDigest, ...content } = candidate as WordDeletionSnapshot;
  const recomputed = deterministicHexHash(JSON.stringify(canonicalize(content)));
  if (recomputed !== integrityDigest) {
    throw new WordDeletionDomainError('SNAPSHOT_DIGEST', 'Snapshot integrity digest mismatch.');
  }
  if (current) {
    if (current.sourceAudioHash && candidate.sourceAudioHash !== current.sourceAudioHash) {
      throw new WordDeletionDomainError('SNAPSHOT_STALE', 'Snapshot source identity is stale.');
    }
    if (current.transcriptRevision && candidate.transcriptRevision !== current.transcriptRevision) {
      throw new WordDeletionDomainError('SNAPSHOT_STALE', 'Snapshot transcript revision is stale.');
    }
    if (
      current.timelineRevision !== undefined &&
      candidate.timelineRevision !== current.timelineRevision
    ) {
      throw new WordDeletionDomainError('SNAPSHOT_STALE', 'Snapshot timeline revision is stale.');
    }
  }
  return true;
}
