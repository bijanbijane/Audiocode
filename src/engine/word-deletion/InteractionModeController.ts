import type { WordInteractionMode } from './WordDeletionTypes';

export type InteractionAction =
  | 'WORD_DELETE'
  | 'WORD_RESTORE'
  | 'BATCH_DELETE'
  | 'NAVIGATE';

export interface InteractionPermissionContext {
  readonly projectAvailable: boolean;
  readonly transcriptAvailable: boolean;
  readonly operationInProgress: boolean;
  readonly hasUndo?: boolean;
  readonly hasRedo?: boolean;
  readonly targetDeleted?: boolean;
}

export class InteractionModeController {
  private mode: WordInteractionMode = 'NAVIGATION';
  private projectId: string | null = null;

  public getMode(): WordInteractionMode {
    return this.mode;
  }

  public reset(opts?: { readonly projectId?: string }): {
    readonly fromMode: WordInteractionMode;
    readonly toMode: WordInteractionMode;
  } {
    const fromMode = this.mode;
    this.mode = 'NAVIGATION';
    this.projectId = opts?.projectId ?? null;
    return { fromMode, toMode: this.mode };
  }

  public setMode(
    nextMode: WordInteractionMode,
    opts?: { readonly projectId?: string; readonly transcriptAvailable?: boolean },
  ): { readonly fromMode: WordInteractionMode; readonly toMode: WordInteractionMode } | null {
    if (nextMode === 'EDIT' && opts?.transcriptAvailable === false) {
      return null;
    }
    const fromMode = this.mode;
    this.mode = nextMode;
    if (opts?.projectId) {
      this.projectId = opts.projectId;
    }
    return { fromMode, toMode: this.mode };
  }

  public canPerform(
    action: InteractionAction,
    context: InteractionPermissionContext,
  ): { readonly allowed: boolean; readonly reason?: string } {
    if (!context.projectAvailable) {
      return { allowed: false, reason: 'پروژه‌ای بارگذاری نشده است.' };
    }
    if (context.operationInProgress) {
      return { allowed: false, reason: 'عملیات دیگری در حال انجام است.' };
    }
    if (action === 'NAVIGATE') {
      return { allowed: true };
    }
    if (!context.transcriptAvailable) {
      return { allowed: false, reason: 'متنی برای ویرایش وجود ندارد.' };
    }
    if (this.mode !== 'EDIT') {
      return { allowed: false, reason: 'ابتدا حالت ویرایش را فعال کنید.' };
    }
    if (action === 'WORD_RESTORE' && context.targetDeleted === false) {
      return { allowed: false, reason: 'این واژه در حال حاضر حذف نشده است.' };
    }
    return { allowed: true };
  }
}
