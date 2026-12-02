import type { FlickRange, PersianWordToken } from '../../contracts/v1_2';

export const WORD_DELETION_SCHEMA_VERSION = '1.0.0' as const;

export type WordDeletionDecisionState = 'ACTIVE' | 'RESTORED' | 'SUPERSEDED';
export type WordDeletionQualityGrade = 'UNASSESSED' | 'GOOD' | 'BEST_EFFORT' | 'FAILED';

export interface WordDeletionQualityAssessment {
  readonly grade: WordDeletionQualityGrade;
  readonly evidenceReferences: readonly string[];
  readonly assessmentRevision: number;
  readonly boundarySourceStartFlicks: number | null;
  readonly boundarySourceEndFlicks: number | null;
  readonly processingMethod: string;
  readonly warnings: readonly string[];
  readonly assessedAtMs: number;
  readonly acousticResolutionId?: string;
  readonly selectedProcessingStartSample?: number;
  readonly selectedProcessingEndSample?: number;
  readonly transitionMethod?: string;
  readonly crossfadeSamples?: number;
  readonly crossfadeCurve?: string;
  readonly technicalValidation?: 'NOT_RUN' | 'PASSED' | 'FAILED';
}

export interface WordDeletionDecision {
  readonly decisionId: string;
  readonly projectId: string;
  readonly sourceAssetId: string;
  readonly sourceAudioHash: string;
  readonly originalTokenId: string;
  readonly trackId: string;
  readonly decisionType: 'WORD_DELETION';
  readonly state: WordDeletionDecisionState;
  readonly createdAtMs: number;
  readonly decisionRevision: number;
  readonly transcriptRevision: string;
  readonly sourceRange: FlickRange;
  readonly restorationDecisionId?: string;
  readonly supersededByDecisionId?: string;
  readonly quality: WordDeletionQualityAssessment;
}

export interface WordDeletionTimelineSegment {
  readonly segmentId: string;
  readonly trackId: string;
  readonly sourceStartFlicks: number;
  readonly sourceEndFlicks: number;
  readonly effectiveStartFlicks: number;
  readonly effectiveEndFlicks: number;
  readonly retained: boolean;
  readonly deletedDecisionId: string | null;
  readonly originalTokenIds: readonly string[];
}

export interface WordDeletionVirtualProjection {
  readonly projectionRevision: number;
  readonly transcriptRevision: string;
  readonly timelineRevision: number;
  readonly segments: readonly WordDeletionTimelineSegment[];
  readonly deletedTokenIds: readonly string[];
  readonly projectionHash: string;
}

export class WordDeletionDomainError extends Error {
  constructor(
    public readonly code:
      | 'UNKNOWN_TOKEN'
      | 'CROSS_PROJECT'
      | 'CROSS_SOURCE'
      | 'INVALID_RANGE'
      | 'DUPLICATE_DECISION'
      | 'INVALID_TRANSITION'
      | 'STALE_REVISION'
      | 'SNAPSHOT_SCHEMA'
      | 'SNAPSHOT_DIGEST'
      | 'SNAPSHOT_STALE'
      | 'CORRUPT_RECORD',
    message: string,
  ) {
    super(message);
    this.name = 'WordDeletionDomainError';
  }
}

export function createDecisionId(params: {
  projectId: string;
  sourceAssetId: string;
  tokenId: string;
  transcriptRevision: string;
  decisionRevision: number;
}): string {
  const base = `${params.projectId}|${params.sourceAssetId}|${params.tokenId}|${params.transcriptRevision}|${params.decisionRevision}`;
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `wd_${crypto.randomUUID()}`;
  }
  let hash = 2166136261;
  for (let i = 0; i < base.length; i++) {
    hash = Math.imul(hash ^ base.charCodeAt(i), 16777619);
  }
  return `wd_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}
