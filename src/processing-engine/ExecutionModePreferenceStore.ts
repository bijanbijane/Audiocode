import type { ExecutionMode } from './UnifiedProcessingContract';

const EXECUTION_MODE_STORAGE_KEY = 'avapardaz:execution_mode';

export class ExecutionModePreferenceStore {
  private currentMode: ExecutionMode;

  constructor(defaultMode: ExecutionMode = 'LOCAL') {
    this.currentMode = this.loadInitial(defaultMode);
  }

  private loadInitial(fallback: ExecutionMode): ExecutionMode {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        const raw = window.localStorage.getItem(EXECUTION_MODE_STORAGE_KEY);
        if (raw === 'LOCAL' || raw === 'CLOUD') {
          return raw;
        }
      } catch {
        // ignore storage errors
      }
    }
    return fallback;
  }

  public getPreferredMode(): ExecutionMode {
    return this.currentMode;
  }

  public setPreferredMode(
    mode: ExecutionMode,
    _opts?: { explicitCloudOptIn?: boolean },
  ): ExecutionMode {
    this.currentMode = mode;
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(EXECUTION_MODE_STORAGE_KEY, mode);
      } catch {
        // ignore storage errors
      }
    }
    return this.currentMode;
  }
}
