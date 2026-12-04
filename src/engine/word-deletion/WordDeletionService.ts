import { deterministicHexHash } from '../../ai-engine/edit-decision/EditProvenance';
import type { PersianWordToken } from '../../contracts/v1_2';
import {
  createWordDeletionSnapshot,
  type WordDeletionSnapshot,
} from './WordDeletionSnapshot';
import type {
  WordDeletionDecision,
  WordDeletionOperationError,
  WordDeletionProjection,
} from './WordDeletionTypes';

export interface WordDeletionServiceOptions {
  readonly projectId: string;
  readonly sourceAssetId: string;
  readonly sourceAudioHash: string;
  readonly transcriptRevision: string;
  readonly timelineRevision?: number;
  readonly initialDecisions?: readonly WordDeletionDecision[];
}

export type WordDeletionActionResult =
  | { readonly ok: true; readonly snapshot: WordDeletionSnapshot }
  | { readonly ok: false; readonly error: WordDeletionOperationError };

export class WordDeletionService {
  private readonly projectId: string;
  private readonly sourceAssetId: string;
  private readonly sourceAudioHash: string;
  private readonly transcriptRevision: string;
  private revision: number;
  private restorationHistoryRevision = 0;
  private decisions: WordDeletionDecision[];
  private undoStack: WordDeletionDecision[][] = [];
  private redoStack: WordDeletionDecision[][] = [];

  constructor(options: WordDeletionServiceOptions) {
    this.projectId = options.projectId;
    this.sourceAssetId = options.sourceAssetId;
    this.sourceAudioHash = options.sourceAudioHash;
    this.transcriptRevision = options.transcriptRevision;
    this.revision = options.timelineRevision ?? 0;
    this.decisions = options.initialDecisions ? [...options.initialDecisions] : [];
  }

  public getRevision(): number {
    return this.revision;
  }

  public getDecisions(): readonly WordDeletionDecision[] {
    return [...this.decisions];
  }

  public replaceDecisions(next: readonly WordDeletionDecision[]): void {
    this.decisions = [...next];
  }

  private buildProjection(): WordDeletionProjection {
    const deletedTokenIds = this.decisions
      .filter((d) => d.state === 'ACTIVE')
      .map((d) => d.originalTokenId);
    return {
      projectionRevision: this.revision,
      transcriptRevision: this.transcriptRevision,
      timelineRevision: this.revision,
      segments: [],
      deletedTokenIds,
      projectionHash: deterministicHexHash(JSON.stringify(deletedTokenIds)),
    };
  }

  public createSnapshot(_tokens: readonly PersianWordToken[]): WordDeletionSnapshot {
    return createWordDeletionSnapshot({
      projectId: this.projectId,
      sourceAssetId: this.sourceAssetId,
      sourceAudioHash: this.sourceAudioHash,
      transcriptRevision: this.transcriptRevision,
      timelineRevision: this.revision,
      deletionDecisionRevision: this.revision,
      restorationHistoryRevision: this.restorationHistoryRevision,
      decisions: this.decisions,
      projection: this.buildProjection(),
    });
  }

  public deleteTokens(params: {
    readonly tokens: readonly PersianWordToken[];
    readonly tokenIds: readonly string[];
    readonly expectedRevision?: number;
  }): WordDeletionActionResult {
    if (
      params.expectedRevision !== undefined &&
      params.expectedRevision !== this.revision
    ) {
      return {
        ok: false,
        error: { code: 'STALE_REVISION', message: 'Revision mismatch during word deletion.' },
      };
    }
    const prev = this.decisions.map((d) => ({ ...d }));
    const now = Date.now();
    let changed = false;

    for (const tokenId of params.tokenIds) {
      const token = params.tokens.find((t) => t.id === tokenId);
      if (!token) {
        return {
          ok: false,
          error: { code: 'TOKEN_NOT_FOUND', message: `Token ${tokenId} not found.` },
        };
      }
      const existing = this.decisions.find((d) => d.originalTokenId === tokenId);
      if (existing) {
        if (existing.state === 'ACTIVE') continue;
        this.decisions = this.decisions.map((d) =>
          d.originalTokenId === tokenId
            ? { ...d, state: 'ACTIVE', revision: this.revision + 1, updatedAtMs: now }
            : d,
        );
        changed = true;
      } else {
        this.decisions.push({
          decisionId: `wdd_${deterministicHexHash(`${this.projectId}:${tokenId}:${now}`).slice(0, 12)}`,
          originalTokenId: token.id,
          trackId: token.trackId,
          sourceRange: { ...token.range },
          wordText: token.displayText || token.originalText,
          state: 'ACTIVE',
          revision: this.revision + 1,
          createdAtMs: now,
          updatedAtMs: now,
        });
        changed = true;
      }
    }

    if (changed) {
      this.undoStack.push(prev);
      this.redoStack = [];
      this.revision += 1;
    }

    return { ok: true, snapshot: this.createSnapshot(params.tokens) };
  }

  public restoreTokens(params: {
    readonly tokens: readonly PersianWordToken[];
    readonly tokenIds: readonly string[];
    readonly expectedRevision?: number;
  }): WordDeletionActionResult {
    if (
      params.expectedRevision !== undefined &&
      params.expectedRevision !== this.revision
    ) {
      return {
        ok: false,
        error: { code: 'STALE_REVISION', message: 'Revision mismatch during word restore.' },
      };
    }
    const prev = this.decisions.map((d) => ({ ...d }));
    const now = Date.now();
    let changed = false;

    for (const tokenId of params.tokenIds) {
      const existing = this.decisions.find(
        (d) => d.originalTokenId === tokenId && d.state === 'ACTIVE',
      );
      if (existing) {
        this.decisions = this.decisions.map((d) =>
          d.originalTokenId === tokenId
            ? { ...d, state: 'RESTORED', revision: this.revision + 1, updatedAtMs: now }
            : d,
        );
        changed = true;
      }
    }

    if (!changed) {
      return {
        ok: false,
        error: { code: 'NOT_DELETED', message: 'No active deleted token to restore.' },
      };
    }

    this.undoStack.push(prev);
    this.redoStack = [];
    this.revision += 1;
    this.restorationHistoryRevision += 1;

    return { ok: true, snapshot: this.createSnapshot(params.tokens) };
  }

  public undo(tokens: readonly PersianWordToken[]): WordDeletionActionResult {
    const prev = this.undoStack.pop();
    if (!prev) {
      return {
        ok: false,
        error: { code: 'INVALID_OPERATION', message: 'Nothing to undo.' },
      };
    }
    this.redoStack.push(this.decisions.map((d) => ({ ...d })));
    this.decisions = prev;
    this.revision += 1;
    return { ok: true, snapshot: this.createSnapshot(tokens) };
  }

  public redo(tokens: readonly PersianWordToken[]): WordDeletionActionResult {
    const next = this.redoStack.pop();
    if (!next) {
      return {
        ok: false,
        error: { code: 'INVALID_OPERATION', message: 'Nothing to redo.' },
      };
    }
    this.undoStack.push(this.decisions.map((d) => ({ ...d })));
    this.decisions = next;
    this.revision += 1;
    return { ok: true, snapshot: this.createSnapshot(tokens) };
  }
}
