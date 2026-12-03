import type { FlickRange } from '../../contracts/v1_2';

export type WordInteractionMode = 'NAVIGATION' | 'EDIT';
export type WordDeletionDecisionState = 'ACTIVE' | 'RESTORED' | 'SUPERSEDED';

export interface WordDeletionDecision {
  readonly decisionId: string;
  readonly originalTokenId: string;
  readonly trackId: string;
  readonly sourceRange: FlickRange;
  readonly wordText: string;
  readonly state: WordDeletionDecisionState;
  readonly revision: number;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export interface WordDeletionProjection {
  readonly projectionRevision: number;
  readonly transcriptRevision: string;
  readonly timelineRevision: number;
  readonly segments: readonly unknown[];
  readonly deletedTokenIds: readonly string[];
  readonly projectionHash: string;
}

export interface WordDeletionQualityAssessment {
  readonly assessmentId: string;
  readonly decisionId: string;
  readonly score: number;
  readonly severity: 'OK' | 'WARNING' | 'CRITICAL';
  readonly notes?: string;
}

export interface WordDeletionOperationError {
  readonly code:
    | 'STALE_REVISION'
    | 'TOKEN_NOT_FOUND'
    | 'ALREADY_DELETED'
    | 'NOT_DELETED'
    | 'INVALID_OPERATION';
  readonly message: string;
}
