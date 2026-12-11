import type { PersianWordToken } from '../../contracts/v1_2';
import { buildWordDeletionProjection } from './WordDeletionProjection';
import { createWordDeletionSnapshot, validateWordDeletionSnapshot } from './WordDeletionSnapshot';
import type { WordDeletionSnapshot } from './WordDeletionSnapshot';
import {
  createDecisionId,
  WordDeletionDomainError,
  type WordDeletionDecision,
  type WordDeletionQualityAssessment,
  type WordDeletionVirtualProjection,
} from './WordDeletionTypes';
import { getTokenSourceRange, getTokenTimelineRange } from './tokenTimebases';

export interface WordDeletionServiceOptions {
  readonly projectId: string;
  readonly sourceAssetId: string;
  readonly sourceAudioHash: string;
  readonly transcriptRevision: string;
  readonly timelineRevision: number;
  readonly initialDecisions?: readonly WordDeletionDecision[];
  readonly nowMs?: () => number;
}

export type WordDeletionOperationResult =
  | { readonly ok: true; readonly snapshot: WordDeletionSnapshot }
  | { readonly ok: false; readonly error: WordDeletionDomainError };

export class WordDeletionService {
  private decisions: readonly WordDeletionDecision[];
  private timelineRevision: number;
  private transcriptRevision: string;
  private deletionDecisionRevision: number;
  private restorationHistoryRevision: number;
  private qualityAssessmentRevision: number;
  private readonly undoStack: WordDeletionDecision[][] = [];
  private readonly redoStack: WordDeletionDecision[][] = [];

  constructor(
    private readonly options: WordDeletionServiceOptions,
  ) {
    this.decisions = Object.freeze([...(options.initialDecisions ?? [])]);
    this.timelineRevision = options.timelineRevision;
    this.transcriptRevision = options.transcriptRevision;
    this.deletionDecisionRevision = options.initialDecisions?.reduce(
      (max, decision) => Math.max(max, decision.decisionRevision),
      0,
    ) ?? 0;
    this.restorationHistoryRevision = this.decisions.filter(
      (decision) => decision.state === 'RESTORED',
    ).length;
    this.qualityAssessmentRevision = 0;
  }

  public getDecisions(): readonly WordDeletionDecision[] {
    return this.decisions;
  }

  public getRevision(): number {
    return this.timelineRevision;
  }

  /** AC-15-020 — bound transcript revision (TranscriptVersionRecord.versionId). */
  public getTranscriptRevision(): string {
    return this.transcriptRevision;
  }

  /**
   * AC-15-020 — when ASR/edit advances transcript revision, stale decisions must not
   * silently apply to ordinal-similar but text-different tokens. Callers may migrate
   * with confirmation by passing migrateConfirmed=true.
   */
  public bindTranscriptRevision(params: {
    readonly transcriptRevision: string;
    readonly migrateConfirmed?: boolean;
  }): { readonly ok: true; readonly staleCleared: boolean } | { readonly ok: false; readonly code: 'STALE_TRANSCRIPT_REVISION' } {
    const next = params.transcriptRevision.trim();
    if (!next) {
      return { ok: false, code: 'STALE_TRANSCRIPT_REVISION' };
    }
    if (next === this.transcriptRevision) {
      return { ok: true, staleCleared: false };
    }
    if (this.decisions.length > 0 && !params.migrateConfirmed) {
      return { ok: false, code: 'STALE_TRANSCRIPT_REVISION' };
    }
    this.transcriptRevision = next;
    if (!params.migrateConfirmed) {
      this.decisions = Object.freeze([]);
      this.undoStack.length = 0;
      this.redoStack.length = 0;
      return { ok: true, staleCleared: true };
    }
    return { ok: true, staleCleared: false };
  }

  public replaceDecisions(
    decisions: readonly WordDeletionDecision[],
  ): void {
    this.decisions = Object.freeze(decisions.map((decision) =>
      Object.freeze({ ...decision }),
    ));
  }

  private validateRevision(expectedRevision?: number): void {
    if (expectedRevision !== undefined && expectedRevision !== this.timelineRevision) {
      throw new WordDeletionDomainError(
        'STALE_REVISION',
        'The requested edit revision does not match the current revision.',
      );
    }
  }

  private validateToken(
    tokens: readonly PersianWordToken[],
    tokenId: string,
  ): PersianWordToken {
    const token = tokens.find((candidate) => candidate.id === tokenId);
    if (!token) throw new WordDeletionDomainError('UNKNOWN_TOKEN', 'Unknown transcript token.');
    if (token.trackId.length === 0) {
      throw new WordDeletionDomainError('INVALID_RANGE', 'Token track is invalid.');
    }
    const timeline = getTokenTimelineRange(token);
    const source = getTokenSourceRange(token);
    for (const range of [timeline, source]) {
      if (
        !Number.isSafeInteger(range.startFlicks) ||
        !Number.isSafeInteger(range.endFlicks) ||
        range.startFlicks < 0 ||
        range.endFlicks <= range.startFlicks
      ) {
        throw new WordDeletionDomainError('INVALID_RANGE', 'Token has an invalid Flick range.');
      }
    }
    return token;
  }

  private commit(next: readonly WordDeletionDecision[], previous: readonly WordDeletionDecision[]): void {
    this.undoStack.push([...previous]);
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack.length = 0;
    this.decisions = Object.freeze(next.map((decision) => Object.freeze({ ...decision })));
    this.timelineRevision++;
  }

  public deleteTokens(params: {
    tokens: readonly PersianWordToken[];
    tokenIds: readonly string[];
    expectedRevision?: number;
  }): WordDeletionOperationResult {
    try {
      this.validateRevision(params.expectedRevision);
      if (params.tokenIds.length === 0) {
        throw new WordDeletionDomainError('INVALID_RANGE', 'Deletion batch is empty.');
      }
      const unique = new Set(params.tokenIds);
      if (unique.size !== params.tokenIds.length) {
        throw new WordDeletionDomainError('DUPLICATE_DECISION', 'Duplicate token in deletion batch.');
      }

      const activeIds = new Set(
        this.decisions
          .filter((decision) => decision.state === 'ACTIVE')
          .map((decision) => decision.originalTokenId),
      );
      const now = this.options.nowMs?.() ?? Date.now();
      const next = [...this.decisions];

      const validatedTokens = [...unique].map((tokenId) =>
        this.validateToken(params.tokens, tokenId),
      );

      for (const tokenId of [...unique]) {
        if (activeIds.has(tokenId)) {
          throw new WordDeletionDomainError('DUPLICATE_DECISION', 'Token is already deleted.');
        }
        this.deletionDecisionRevision++;
        const token = validatedTokens.find((candidate) => candidate.id === tokenId)!;
        next.push(Object.freeze({
          decisionId: createDecisionId({
            projectId: this.options.projectId,
            sourceAssetId: this.options.sourceAssetId,
            tokenId,
            transcriptRevision: this.transcriptRevision,
            decisionRevision: this.deletionDecisionRevision,
          }),
          projectId: this.options.projectId,
          sourceAssetId: this.options.sourceAssetId,
          sourceAudioHash: this.options.sourceAudioHash,
          originalTokenId: token.id,
          trackId: token.trackId,
          decisionType: 'WORD_DELETION',
          state: 'ACTIVE',
          createdAtMs: now,
          decisionRevision: this.deletionDecisionRevision,
          transcriptRevision: this.transcriptRevision,
          sourceRange: Object.freeze({ ...getTokenSourceRange(token) }),
          quality: Object.freeze({
            grade: 'UNASSESSED',
            evidenceReferences: Object.freeze([]),
            assessmentRevision: 0,
            boundarySourceStartFlicks: null,
            boundarySourceEndFlicks: null,
            processingMethod: 'NOT_ASSESSED',
            warnings: Object.freeze([]),
            assessedAtMs: now,
          }),
        }));
      }
      const previous = this.decisions;
      this.commit(next, previous);
      return { ok: true, snapshot: this.createSnapshot(params.tokens) };
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof WordDeletionDomainError
            ? error
            : new WordDeletionDomainError('CORRUPT_RECORD', 'Unexpected deletion failure.'),
      };
    }
  }

  public restoreTokens(params: {
    tokens: readonly PersianWordToken[];
    tokenIds: readonly string[];
    expectedRevision?: number;
  }): WordDeletionOperationResult {
    try {
      this.validateRevision(params.expectedRevision);
      const unique = new Set(params.tokenIds);
      if (unique.size !== params.tokenIds.length) {
        throw new WordDeletionDomainError('DUPLICATE_DECISION', 'Duplicate token in restoration batch.');
      }
      const validatedTokenIds = [...unique].map((tokenId) => {
        this.validateToken(params.tokens, tokenId);
        return tokenId;
      });
      const now = this.options.nowMs?.() ?? Date.now();
      const next = this.decisions.map((decision) => ({ ...decision }));
      for (const tokenId of validatedTokenIds) {
        const activeIndex = next.findIndex(
          (decision) =>
            decision.originalTokenId === tokenId &&
            decision.projectId === this.options.projectId &&
            decision.sourceAssetId === this.options.sourceAssetId &&
            decision.state === 'ACTIVE',
        );
        if (activeIndex < 0) {
          throw new WordDeletionDomainError('INVALID_TRANSITION', 'Token is not deleted.');
        }
        const active = next[activeIndex];
        this.restorationHistoryRevision++;
        this.deletionDecisionRevision++;
        next[activeIndex] = {
          ...active,
          state: 'RESTORED',
          decisionRevision: this.decisionRevisionForRestore(active.decisionRevision),
          restorationDecisionId: `restore_${this.deletionDecisionRevision}`,
        };
      }
      const previous = this.decisions;
      this.commit(next, previous);
      return { ok: true, snapshot: this.createSnapshot(params.tokens) };
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof WordDeletionDomainError
            ? error
            : new WordDeletionDomainError('CORRUPT_RECORD', 'Unexpected restoration failure.'),
      };
    }
  }

  private decisionRevisionForRestore(previousRevision: number): number {
    return Math.max(previousRevision + 1, this.deletionDecisionRevision);
  }

  public buildProjection(
    tokens: readonly PersianWordToken[],
  ): WordDeletionVirtualProjection {
    return buildWordDeletionProjection({
      tokens,
      decisions: this.decisions,
      projectId: this.options.projectId,
      sourceAssetId: this.options.sourceAssetId,
      sourceAudioHash: this.options.sourceAudioHash,
      transcriptRevision: this.transcriptRevision,
      timelineRevision: this.timelineRevision,
    });
  }

  public createSnapshot(
    tokens: readonly PersianWordToken[],
  ): WordDeletionSnapshot {
    const projection = this.buildProjection(tokens);
    const quality = this.decisions.map((decision) => decision.quality);
    return createWordDeletionSnapshot({
      projectId: this.options.projectId,
      sourceAssetId: this.options.sourceAssetId,
      sourceAudioHash: this.options.sourceAudioHash,
      transcriptRevision: this.transcriptRevision,
      timelineRevision: this.timelineRevision,
      deletionDecisionRevision: this.deletionDecisionRevision,
      restorationHistoryRevision: this.restorationHistoryRevision,
      decisions: this.decisions,
      projection,
      qualityAssessments: quality,
      qualityAssessmentRevision: this.qualityAssessmentRevision,
      createdAtMs: this.options.nowMs?.() ?? Date.now(),
    });
  }

  public validateSnapshot(snapshot: unknown): boolean {
    return validateWordDeletionSnapshot(snapshot, {
      sourceAudioHash: this.options.sourceAudioHash,
      transcriptRevision: this.transcriptRevision,
      timelineRevision: this.timelineRevision,
    });
  }

  public assessQuality(params: {
    tokens: readonly PersianWordToken[];
    decisionId: string;
    grade: 'UNASSESSED' | 'GOOD' | 'BEST_EFFORT' | 'FAILED';
    evidenceReferences: readonly string[];
    boundarySourceStartFlicks: number | null;
    boundarySourceEndFlicks: number | null;
    processingMethod: string;
    warnings: readonly string[];
  }): WordDeletionOperationResult {
    try {
      const grade: 'UNASSESSED' | 'GOOD' | 'BEST_EFFORT' | 'FAILED' = params.grade;
      if (grade === 'GOOD' && params.evidenceReferences.length === 0) {
        throw new WordDeletionDomainError(
          'INVALID_TRANSITION',
          'GOOD quality requires acoustic evidence references.',
        );
      }
      const decisionIndex = this.decisions.findIndex(
        (decision) => decision.decisionId === params.decisionId,
      );
      if (decisionIndex < 0) {
        throw new WordDeletionDomainError('UNKNOWN_TOKEN', 'Unknown deletion decision.');
      }
      const now = this.options.nowMs?.() ?? Date.now();
      this.qualityAssessmentRevision++;
      const previous = this.decisions;
      const next = this.decisions.map((decision, index) =>
        index === decisionIndex
          ? {
              ...decision,
              quality: {
                grade,
                evidenceReferences: Object.freeze([...params.evidenceReferences]),
                assessmentRevision: this.qualityAssessmentRevision,
                boundarySourceStartFlicks: params.boundarySourceStartFlicks,
                boundarySourceEndFlicks: params.boundarySourceEndFlicks,
                processingMethod: params.processingMethod,
                warnings: Object.freeze([...params.warnings]),
                assessedAtMs: now,
              } as WordDeletionQualityAssessment,
            }
          : decision,
      );
      this.commit(next, previous);
      return {
        ok: true,
        snapshot: this.createSnapshot(params.tokens),
      };
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof WordDeletionDomainError
            ? error
            : new WordDeletionDomainError('CORRUPT_RECORD', 'Unexpected quality failure.'),
      };
    }
  }

  public undo(tokens: readonly PersianWordToken[]): WordDeletionOperationResult {
    const previous = this.undoStack.pop();
    if (!previous) {
      return {
        ok: false,
        error: new WordDeletionDomainError('INVALID_TRANSITION', 'No deletion operation to undo.'),
      };
    }
    this.redoStack.push([...this.decisions]);
    this.decisions = Object.freeze(previous.map((decision) => Object.freeze({ ...decision })));
    this.timelineRevision++;
    return { ok: true, snapshot: this.createSnapshot(tokens) };
  }

  public redo(tokens: readonly PersianWordToken[]): WordDeletionOperationResult {
    const next = this.redoStack.pop();
    if (!next) {
      return {
        ok: false,
        error: new WordDeletionDomainError('INVALID_TRANSITION', 'No deletion operation to redo.'),
      };
    }
    this.undoStack.push([...this.decisions]);
    this.decisions = Object.freeze(next.map((decision) => Object.freeze({ ...decision })));
    this.timelineRevision++;
    return { ok: true, snapshot: this.createSnapshot(tokens) };
  }

  public reconcileAgainstTranscript(
    tokens: readonly PersianWordToken[],
  ): void {
    const tokenIds = new Set(tokens.map((token) => token.id));
    if (this.decisions.some((decision) => !tokenIds.has(decision.originalTokenId))) {
      throw new WordDeletionDomainError(
        'UNKNOWN_TOKEN',
        'Deletion decisions contain tokens absent from the transcript revision.',
      );
    }
  }
}
