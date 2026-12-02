export type InteractionMode = 'NAVIGATION' | 'EDIT';

export type InteractionOperation =
  | 'TRANSCRIPT_SELECT'
  | 'TRANSCRIPT_NAVIGATE'
  | 'TIMELINE_SEEK'
  | 'PLAYBACK_START'
  | 'PLAYBACK_STOP'
  | 'WORD_DELETE'
  | 'WORD_RESTORE'
  | 'BATCH_DELETE'
  | 'UNDO'
  | 'REDO'
  | 'PREVIEW'
  | 'QUALITY_INSPECT';

export interface InteractionPermissionContext {
  readonly projectAvailable: boolean;
  readonly transcriptAvailable: boolean;
  readonly operationInProgress: boolean;
  readonly hasUndo: boolean;
  readonly hasRedo: boolean;
  readonly targetDeleted?: boolean;
}

export interface InteractionPermissionResult {
  readonly allowed: boolean;
  readonly reason: 'ALLOWED' | 'MODE_DENIED' | 'NO_PROJECT' | 'NO_TRANSCRIPT' | 'OPERATION_BUSY' | 'NO_HISTORY' | 'INVALID_STATE';
}

export interface InteractionModeTransition {
  readonly fromMode: InteractionMode;
  readonly toMode: InteractionMode;
  readonly revision: number;
  readonly timestampMs: number;
  readonly projectId: string | null;
}
