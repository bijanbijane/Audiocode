import type { DeviceTier } from '../../runtime/ResilientAiRuntime';

export interface StudioBootstrapEnvironmentResult {
  readonly phase: 'booting' | 'ready' | 'degraded' | 'failed';
  readonly message?: string;
  /** True only when persistent storage was granted. */
  readonly persistGranted?: boolean;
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
 *
 * Persist denial/unavailability degrades durability claims but must NOT abort
 * recovery/capability/calibration — Shahab/OPFS can still run for the session.
 */
export async function runStudioBootstrapEnvironment(
  options: StudioBootstrapEnvironmentOptions,
): Promise<StudioBootstrapEnvironmentResult> {
  if (options.signal.aborted) return abortedResult();

  let persistGranted = false;
  let persistMessage: string | undefined;
  try {
    persistGranted = await options.storagePersist();
  } catch (err) {
    if (options.signal.aborted) return abortedResult();
    const msg = err instanceof Error ? err.message : String(err);
    persistGranted = false;
    persistMessage = msg === 'denied' ? 'STORAGE_PERSIST_DENIED' : msg;
  }
  if (options.signal.aborted) return abortedResult();
  if (!persistGranted) {
    persistMessage = persistMessage ?? 'STORAGE_PERSIST_DENIED';
  }

  try {
    await options.inspectRecovery();
  } catch (err) {
    if (options.signal.aborted) return abortedResult();
    return {
      phase: 'failed',
      persistGranted,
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
      persistGranted,
      message: err instanceof Error ? err.message : String(err),
    };
  }
  if (options.signal.aborted) return abortedResult();

  let calibrationMessage: string | undefined;
  try {
    await options.calibrate();
  } catch (err) {
    if (options.signal.aborted) return abortedResult();
    calibrationMessage = err instanceof Error ? err.message : String(err);
  }
  if (options.signal.aborted) return abortedResult();

  if (!persistGranted || calibrationMessage) {
    return {
      phase: 'degraded',
      persistGranted,
      message: persistMessage ?? calibrationMessage ?? 'STORAGE_PERSIST_DENIED',
    };
  }

  return { phase: 'ready', persistGranted: true };
}
