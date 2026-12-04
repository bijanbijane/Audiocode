import type {
  InteractionMode,
  InteractionOperation,
  InteractionPermissionContext,
  InteractionPermissionResult,
  InteractionModeTransition,
} from './InteractionModeTypes';

export class InteractionModeController {
  private mode: InteractionMode = 'NAVIGATION';
  private revision = 0;
  private projectId: string | null = null;
  private lastTransitionAtMs = 0;

  public getMode(): InteractionMode {
    return this.mode;
  }

  public getRevision(): number {
    return this.revision;
  }

  public getProjectId(): string | null {
    return this.projectId;
  }

  public reset(params: { projectId: string | null; nowMs?: number }): InteractionModeTransition {
    const previous = this.mode;
    this.projectId = params.projectId;
    this.mode = 'NAVIGATION';
    this.revision++;
    this.lastTransitionAtMs = params.nowMs ?? Date.now();
    return {
      fromMode: previous,
      toMode: 'NAVIGATION',
      revision: this.revision,
      timestampMs: this.lastTransitionAtMs,
      projectId: this.projectId,
    };
  }

  public setMode(
    nextMode: InteractionMode,
    params: { projectId: string | null; transcriptAvailable: boolean; nowMs?: number },
  ): InteractionModeTransition | null {
    if (nextMode !== 'NAVIGATION' && nextMode !== 'EDIT') return null;
    if (nextMode === 'EDIT' && (!params.projectId || !params.transcriptAvailable)) return null;

    if (this.mode === nextMode) {
      this.projectId = params.projectId;
      return null;
    }

    const previous = this.mode;
    this.projectId = params.projectId;
    this.mode = nextMode;
    this.revision++;
    this.lastTransitionAtMs = params.nowMs ?? Date.now();
    return {
      fromMode: previous,
      toMode: nextMode,
      revision: this.revision,
      timestampMs: this.lastTransitionAtMs,
      projectId: this.projectId,
    };
  }

  public canPerform(
    operation: InteractionOperation,
    context: InteractionPermissionContext,
  ): InteractionPermissionResult {
    if (!context.projectAvailable) {
      return { allowed: false, reason: 'NO_PROJECT' };
    }
    if (operation === 'TRANSCRIPT_SELECT' || operation === 'TRANSCRIPT_NAVIGATE' ||
      operation === 'TIMELINE_SEEK' || operation === 'PLAYBACK_START' ||
      operation === 'PLAYBACK_STOP' || operation === 'QUALITY_INSPECT') {
      if (!context.transcriptAvailable && operation === 'QUALITY_INSPECT') {
        return { allowed: false, reason: 'NO_TRANSCRIPT' };
      }
      return { allowed: true, reason: 'ALLOWED' };
    }
    if (operation === 'UNDO') {
      return context.hasUndo
        ? { allowed: true, reason: 'ALLOWED' }
        : { allowed: false, reason: 'NO_HISTORY' };
    }
    if (operation === 'REDO') {
      return context.hasRedo
        ? { allowed: true, reason: 'ALLOWED' }
        : { allowed: false, reason: 'NO_HISTORY' };
    }
    if (context.operationInProgress) {
      return { allowed: false, reason: 'OPERATION_BUSY' };
    }
    if (!context.transcriptAvailable) {
      return { allowed: false, reason: 'NO_TRANSCRIPT' };
    }
    if (this.mode !== 'EDIT') {
      return { allowed: false, reason: 'MODE_DENIED' };
    }
    if (operation === 'WORD_RESTORE' && context.targetDeleted !== true) {
      return { allowed: false, reason: 'INVALID_STATE' };
    }
    if (operation === 'WORD_DELETE' || operation === 'WORD_RESTORE' ||
      operation === 'BATCH_DELETE' || operation === 'PREVIEW') {
      return { allowed: true, reason: 'ALLOWED' };
    }
    return { allowed: false, reason: 'INVALID_STATE' };
  }

  public isIdempotentTransition(nextMode: InteractionMode): boolean {
    return this.mode === nextMode;
  }
}
