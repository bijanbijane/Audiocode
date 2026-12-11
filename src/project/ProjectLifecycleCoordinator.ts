import { TimelineHistoryManager } from '../engine/timeline';
import type { EditTransaction } from '../contracts/v1_2';
import {
  createFinalHistoryManagerForProject,
  shouldRestoreHistoryForOpen,
  type PersistedHistoryStacks,
} from './historyRestoreOrchestration';
import {
  applyJournalIfCurrent,
  type DurableJournalEntryLike,
  type JournalApplyResult,
} from './journalLoadGuard';

/**
 * Canonical owners for studio project session slices (AC-05-002).
 * View React state must derive from / stay in sync with these roles.
 */
export const PROJECT_OWNERSHIP = {
  projectSession: 'ProjectLifecycleCoordinator',
  tracks: 'ProjectLifecycleCoordinator.canonicalTracks',
  tokens: 'ProjectLifecycleCoordinator.canonicalTokens',
  recommendations: 'ProjectLifecycleCoordinator.canonicalRecommendations',
  workflowLifecycle: 'StudioWorkflowController',
  durablePersistence: 'ProjectLibraryStore',
  historyStacks: 'TimelineHistoryManager via ProjectLifecycleCoordinator',
} as const;

export interface ProjectOpenIdentity {
  readonly projectId: string;
  readonly requestSequence: number;
}

export interface ProjectSessionSnapshot {
  readonly projectId: string;
  readonly editRevision: number;
  readonly tracksDigest: string;
  readonly tokensDigest: string;
  readonly recommendationsDigest: string;
}

export interface JournalLoadRequest {
  readonly identity: ProjectOpenIdentity;
  readonly baseEditRevision: number;
  readonly loadJournal: () => Promise<readonly DurableJournalEntryLike[]>;
  readonly getCurrentSequence: () => number;
  readonly getActiveProjectId: () => string | null;
  readonly onApplied: (revision: number) => void;
  readonly onInvalidChain?: () => void;
  readonly onLoadError?: () => void;
}

/**
 * AC-05-001: owns open/reopen orchestration for history restore + guarded journal load
 * + initial project session sync. App must not inline buggy open/history/journal order.
 */
export class ProjectLifecycleCoordinator {
  private historyManager: TimelineHistoryManager = new TimelineHistoryManager();
  private activeProjectId: string | null = null;
  private openSequence = 0;
  private editRevision = 0;
  private canonicalTracksDigest = '';
  private canonicalTokensDigest = '';
  private canonicalRecommendationsDigest = '';
  private switchGeneration = 0;

  public getHistoryManager(): TimelineHistoryManager {
    return this.historyManager;
  }

  public getActiveProjectId(): string | null {
    return this.activeProjectId;
  }

  public getEditRevision(): number {
    return this.editRevision;
  }

  public beginOpenRequest(): ProjectOpenIdentity & { previousProjectId: string | null } {
    const previousProjectId = this.activeProjectId;
    const requestSequence = ++this.openSequence;
    return { projectId: '', requestSequence, previousProjectId };
  }

  public nextOpenSequence(): number {
    return ++this.openSequence;
  }

  public getOpenSequence(): number {
    return this.openSequence;
  }

  public isOpenCurrent(requestSequence: number): boolean {
    return requestSequence === this.openSequence;
  }

  /**
   * AC-05-003: create the FINAL history manager for this open, restore once, install it.
   * Never restore onto a throwaway then replace with empty.
   */
  public installFinalHistoryForOpen(
    persisted: PersistedHistoryStacks | null | undefined,
    _previousActiveProjectId: string | null = this.activeProjectId,
  ): TimelineHistoryManager {
    void shouldRestoreHistoryForOpen(_previousActiveProjectId);
    this.historyManager = createFinalHistoryManagerForProject(persisted);
    return this.historyManager;
  }

  /**
   * AC-05-002: project switch as a single transaction — bind identity + digests together.
   */
  public commitProjectSwitch(params: {
    readonly projectId: string;
    readonly editRevision: number;
    readonly tracksDigest: string;
    readonly tokensDigest: string;
    readonly recommendationsDigest: string;
    readonly history?: PersistedHistoryStacks | null;
  }): { readonly generation: number; readonly snapshot: ProjectSessionSnapshot } {
    this.switchGeneration += 1;
    if (params.history !== undefined) {
      this.installFinalHistoryForOpen(params.history, this.activeProjectId);
    }
    this.activeProjectId = params.projectId;
    this.editRevision = params.editRevision;
    this.canonicalTracksDigest = params.tracksDigest;
    this.canonicalTokensDigest = params.tokensDigest;
    this.canonicalRecommendationsDigest = params.recommendationsDigest;
    return {
      generation: this.switchGeneration,
      snapshot: this.getSnapshot(),
    };
  }

  public getSnapshot(): ProjectSessionSnapshot {
    return {
      projectId: this.activeProjectId ?? '',
      editRevision: this.editRevision,
      tracksDigest: this.canonicalTracksDigest,
      tokensDigest: this.canonicalTokensDigest,
      recommendationsDigest: this.canonicalRecommendationsDigest,
    };
  }

  public applyViewDigests(params: {
    readonly projectId: string | null;
    readonly editRevision: number;
    readonly tracksDigest: string;
    readonly tokensDigest: string;
    readonly recommendationsDigest: string;
  }): { readonly ok: boolean; readonly divergences: string[] } {
    const divergences: string[] = [];
    if ((params.projectId ?? null) !== this.activeProjectId) {
      divergences.push('projectId');
    }
    if (params.editRevision !== this.editRevision) {
      divergences.push('editRevision');
    }
    if (params.tracksDigest !== this.canonicalTracksDigest) {
      divergences.push('tracks');
    }
    if (params.tokensDigest !== this.canonicalTokensDigest) {
      divergences.push('tokens');
    }
    if (params.recommendationsDigest !== this.canonicalRecommendationsDigest) {
      divergences.push('recommendations');
    }
    return { ok: divergences.length === 0, divergences };
  }

  /** Detect artificial divergence (invariant helper for AC-05-002). */
  public detectOwnershipDivergence(view: {
    readonly projectId: string | null;
    readonly editRevision: number;
    readonly tracksDigest: string;
    readonly tokensDigest: string;
    readonly recommendationsDigest: string;
  }): string[] {
    return this.applyViewDigests(view).divergences;
  }

  public updateCanonicalAfterEdit(params: {
    readonly editRevision: number;
    readonly tracksDigest: string;
    readonly tokensDigest: string;
    readonly recommendationsDigest: string;
  }): void {
    this.editRevision = params.editRevision;
    this.canonicalTracksDigest = params.tracksDigest;
    this.canonicalTokensDigest = params.tokensDigest;
    this.canonicalRecommendationsDigest = params.recommendationsDigest;
  }

  public applyJournalResultSync(params: {
    readonly requestSequence: number;
    readonly expectedProjectId: string;
    readonly journalEntries: readonly DurableJournalEntryLike[];
    readonly baseEditRevision: number;
  }): JournalApplyResult {
    const result = applyJournalIfCurrent({
      requestSequence: params.requestSequence,
      currentSequence: this.openSequence,
      expectedProjectId: params.expectedProjectId,
      activeProjectId: this.activeProjectId,
      journalEntries: params.journalEntries,
      baseEditRevision: params.baseEditRevision,
    });
    if (result.applied && typeof result.revision === 'number') {
      this.editRevision = result.revision;
    }
    return result;
  }

  /**
   * AC-05-004: guarded async journal load — stale completions never mutate session.
   */
  public scheduleGuardedJournalLoad(request: JournalLoadRequest): void {
    const { identity, baseEditRevision } = request;
    void request
      .loadJournal()
      .then((journalEntries) => {
        const result = applyJournalIfCurrent({
          requestSequence: identity.requestSequence,
          currentSequence: request.getCurrentSequence(),
          expectedProjectId: identity.projectId,
          activeProjectId: request.getActiveProjectId(),
          journalEntries,
          baseEditRevision,
        });
        if (!result.applied) {
          if (result.reason === 'INVALID_CHAIN') request.onInvalidChain?.();
          return;
        }
        // Identity must still match active session (App/coordinator may share sequence via getters).
        if (request.getActiveProjectId() !== identity.projectId) {
          return;
        }
        if (typeof result.revision === 'number') {
          this.editRevision = result.revision;
          request.onApplied(result.revision);
        }
      })
      .catch(() => {
        if (identity.requestSequence !== request.getCurrentSequence()) return;
        if (request.getActiveProjectId() !== identity.projectId) return;
        request.onLoadError?.();
      });
  }

  public restoreUndoRedoForTests(undo: readonly EditTransaction[], redo: readonly EditTransaction[]): void {
    this.historyManager = createFinalHistoryManagerForProject({ undo, redo });
  }
}

export function digestJson(value: unknown): string {
  return JSON.stringify(value);
}
