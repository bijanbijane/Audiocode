/**
 * AC-08-007: bootstrap readiness barrier — protected actions gated until READY|DEGRADED.
 */

export type StudioBootstrapPhase = 'BOOTING' | 'READY' | 'DEGRADED' | 'FAILED';

export interface StudioBootstrapSnapshot {
  readonly phase: StudioBootstrapPhase;
  readonly persistOk: boolean | null;
  readonly recoveryOk: boolean | null;
  readonly calibrationOk: boolean | null;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

export type StudioBootstrapEvent =
  | { readonly type: 'START' }
  | { readonly type: 'PERSIST'; readonly ok: boolean }
  | { readonly type: 'RECOVERY'; readonly ok: boolean; readonly error?: string }
  | { readonly type: 'CALIBRATION'; readonly ok: boolean; readonly error?: string }
  | { readonly type: 'FAIL'; readonly code: string; readonly message: string };

export function createInitialBootstrapSnapshot(): StudioBootstrapSnapshot {
  return {
    phase: 'BOOTING',
    persistOk: null,
    recoveryOk: null,
    calibrationOk: null,
  };
}

export function reduceBootstrapState(
  prev: StudioBootstrapSnapshot,
  event: StudioBootstrapEvent,
): StudioBootstrapSnapshot {
  if (prev.phase === 'FAILED' && event.type !== 'START') return prev;

  switch (event.type) {
    case 'START':
      return createInitialBootstrapSnapshot();
    case 'PERSIST': {
      if (!event.ok) {
        return {
          ...prev,
          persistOk: false,
          phase: 'FAILED',
          errorCode: 'STORAGE_PERSIST_FAILED',
          errorMessage: 'navigator.storage.persist failed closed',
        };
      }
      return maybeFinalize({ ...prev, persistOk: true });
    }
    case 'RECOVERY': {
      if (!event.ok) {
        return {
          ...prev,
          recoveryOk: false,
          phase: 'FAILED',
          errorCode: 'CRASH_RECOVERY_FAILED',
          errorMessage: event.error ?? 'Crash recovery failed',
        };
      }
      return maybeFinalize({ ...prev, recoveryOk: true });
    }
    case 'CALIBRATION': {
      // Calibration is optional — failure degrades, never hangs or hard-fails bootstrap.
      const next: StudioBootstrapSnapshot = {
        ...prev,
        calibrationOk: event.ok,
        ...(event.ok
          ? {}
          : {
              phase: prev.phase === 'FAILED' ? prev.phase : 'DEGRADED',
              errorCode: prev.errorCode ?? 'CALIBRATION_DEGRADED',
              errorMessage: event.error ?? 'Hardware calibration skipped',
            }),
      };
      return maybeFinalize(next);
    }
    case 'FAIL':
      return {
        ...prev,
        phase: 'FAILED',
        errorCode: event.code,
        errorMessage: event.message,
      };
    default:
      return prev;
  }
}

function maybeFinalize(state: StudioBootstrapSnapshot): StudioBootstrapSnapshot {
  if (state.phase === 'FAILED') return state;
  if (state.persistOk === null || state.recoveryOk === null || state.calibrationOk === null) {
    return state;
  }
  if (state.persistOk === false) {
    return {
      ...state,
      phase: 'FAILED',
      errorCode: 'STORAGE_PERSIST_FAILED',
      errorMessage: 'navigator.storage.persist failed closed',
    };
  }
  if (state.phase === 'DEGRADED') return state;
  return { ...state, phase: 'READY' };
}

/** Protected studio actions (ASR, model install, destructive edits) require READY or explicit DEGRADED. */
export function areProtectedActionsEnabled(snapshot: StudioBootstrapSnapshot): boolean {
  return snapshot.phase === 'READY' || snapshot.phase === 'DEGRADED';
}
