import type { DeviceTier } from '../../runtime/ResilientAiRuntime';

export interface StudioBootstrapEnvironmentResult {
  readonly phase: 'booting' | 'ready' | 'degraded' | 'failed';
  readonly message?: string;
}

export interface StudioBootstrapEnvironmentOptions {
  readonly signal: AbortSignal;
  readonly storagePersist: () => Promise<boolean>;
  readonly inspectRecovery: () => Promise<void>;
  readonly detectCapability: () => Promise<{ readonly tier: DeviceTier; readonly recommendedBackend: string }>;
  readonly calibrate: () => Promise<void>;
}

function abortedResult(): StudioBootstrapEnvironmentResult {
  return { phase: 'failed', message: 'BOOTSTRAP_ABORTED' };
}

/**
 * Testable bootstrap sequence extracted from {@link StudioRootBootstrapper}.
 */
export async function runStudioBootstrapEnvironment(
  options: StudioBootstrapEnvironmentOptions,
): Promise<StudioBootstrapEnvironmentResult> {
  if (options.signal.aborted) return abortedResult();

  let persistOk = false;
  try {
    persistOk = await options.storagePersist();
  } catch (err) {
    if (options.signal.aborted) return abortedResult();
    const msg = err instanceof Error ? err.message : String(err);
    return {
      phase: 'degraded',
      message: msg === 'denied' ? 'STORAGE_PERSIST_DENIED' : msg,
    };
  }
  if (options.signal.aborted) return abortedResult();
  if (!persistOk) {
    // First-visit browsers often deny persistent storage; continue degraded.
    return { phase: 'degraded', message: 'STORAGE_PERSIST_DENIED' };
  }

  try {
    await options.inspectRecovery();
  } catch (err) {
    if (options.signal.aborted) return abortedResult();
    return {
      phase: 'failed',
      message: err instanceof Error ? err.message : String(err),
    };
  }
  if (options.signal.aborted) return abortedResult();

  try {
    await options.detectCapability();
  } catch (err) {
    if (options.signal.aborted) return abortedResult();
    return {
      phase: 'failed',
      message: err instanceof Error ? err.message : String(err),
    };
  }
  if (options.signal.aborted) return abortedResult();

  try {
    await options.calibrate();
  } catch (err) {
    if (options.signal.aborted) return abortedResult();
    return {
      phase: 'degraded',
      message: err instanceof Error ? err.message : String(err),
    };
  }
  if (options.signal.aborted) return abortedResult();

  return { phase: 'ready' };
}