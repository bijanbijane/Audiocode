import React, { useEffect, useState } from 'react';
import {
  DeviceTier,
  ResilientAiRuntimeManager,
} from '../../runtime/ResilientAiRuntime';
import {
  EmpiricalHardwareProfile,
  HardwareBenchmarkProfiler,
} from '../../runtime/HardwareBenchmarkProfiler';
import { CrashRecoveryAndSessionLock } from '../../runtime/CrashRecoveryAndSessionLock';

export type BootstrapPhase = 'booting' | 'ready' | 'degraded' | 'failed';

export interface BootstrapDiagnosticSummary {
  readonly crossOriginIsolated: boolean;
  readonly opfsPersisted: boolean;
  readonly dirtyRecoveryDetected: boolean;
  readonly hardwareProfile: EmpiricalHardwareProfile;
  readonly resolvedTier: DeviceTier;
  readonly maxSafeRamMb: number;
}

export function resolveEffectiveDeviceTier(
  detectedTier: DeviceTier,
  searchQuery?: string,
): DeviceTier {
  if (searchQuery) {
    const params = new URLSearchParams(searchQuery);
    const tierParam = params.get('tier');
    if (tierParam === 'mobile') return 'MOBILE_COMPANION';
    if (tierParam === 'tablet') return 'TABLET_STUDIO';
    if (tierParam === 'desktop') return 'DESKTOP_STUDIO';
  }
  return detectedTier;
}

export interface BootstrapEnvironmentResult {
  readonly phase: Exclude<BootstrapPhase, 'booting'>;
  readonly message?: string;
  readonly opfsPersisted: boolean;
  readonly recoveryInspected: boolean;
  readonly calibrated: boolean;
}

/**
 * AC-05-005: cancellable bootstrap with explicit ready/degraded/failed outcomes.
 */
export async function runStudioBootstrapEnvironment(params: {
  readonly signal: AbortSignal;
  readonly storagePersist?: () => Promise<boolean>;
  readonly inspectRecovery?: () => Promise<unknown>;
  readonly detectCapability?: () => Promise<{ tier: DeviceTier; recommendedBackend: string }>;
  readonly calibrate?: (tier: DeviceTier, backend: string) => Promise<unknown>;
}): Promise<BootstrapEnvironmentResult> {
  if (params.signal.aborted) {
    return {
      phase: 'failed',
      message: 'BOOTSTRAP_ABORTED',
      opfsPersisted: false,
      recoveryInspected: false,
      calibrated: false,
    };
  }

  let opfsPersisted = false;
  let recoveryInspected = false;
  let calibrated = false;
  const warnings: string[] = [];

  try {
    if (params.storagePersist) {
      try {
        opfsPersisted = await params.storagePersist();
      } catch {
        warnings.push('STORAGE_PERSIST_DENIED');
      }
    } else if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      try {
        opfsPersisted = await navigator.storage.persist();
      } catch {
        warnings.push('STORAGE_PERSIST_DENIED');
      }
    }
    if (params.signal.aborted) throw new Error('BOOTSTRAP_ABORTED');

    if (params.inspectRecovery) {
      await params.inspectRecovery();
      recoveryInspected = true;
    } else {
      const crashLock = new CrashRecoveryAndSessionLock();
      await crashLock.inspectCrashRecovery('proj_persian_studio_default');
      recoveryInspected = true;
    }
    if (params.signal.aborted) throw new Error('BOOTSTRAP_ABORTED');

    try {
      if (params.detectCapability && params.calibrate) {
        const cap = await params.detectCapability();
        if (params.signal.aborted) throw new Error('BOOTSTRAP_ABORTED');
        await params.calibrate(cap.tier, cap.recommendedBackend);
        calibrated = true;
      } else {
        const runtimeMgr = new ResilientAiRuntimeManager();
        const cap = await runtimeMgr.detectCapabilityTier();
        if (params.signal.aborted) throw new Error('BOOTSTRAP_ABORTED');
        await HardwareBenchmarkProfiler.runEmpiricalCalibration(
          cap.tier,
          cap.recommendedBackend,
        );
        calibrated = true;
      }
    } catch (err) {
      if (params.signal.aborted || String(err).includes('BOOTSTRAP_ABORTED')) throw err;
      warnings.push('CALIBRATION_REJECTED');
    }

    if (params.signal.aborted) throw new Error('BOOTSTRAP_ABORTED');

    if (warnings.length > 0) {
      return {
        phase: 'degraded',
        message: warnings.join(','),
        opfsPersisted,
        recoveryInspected,
        calibrated,
      };
    }
    return {
      phase: 'ready',
      opfsPersisted,
      recoveryInspected,
      calibrated,
    };
  } catch (err) {
    if (params.signal.aborted || String(err).includes('BOOTSTRAP_ABORTED')) {
      return {
        phase: 'failed',
        message: 'BOOTSTRAP_ABORTED',
        opfsPersisted,
        recoveryInspected,
        calibrated,
      };
    }
    return {
      phase: 'failed',
      message: err instanceof Error ? err.message : String(err),
      opfsPersisted,
      recoveryInspected,
      calibrated,
    };
  }
}

interface StudioRootBootstrapperProps {
  desktopStudioElement?: React.ReactElement;
}

/**
 * Adaptive Studio Root Bootstrapper (AC-05-005 state machine).
 */
export const StudioRootBootstrapper: React.FC<StudioRootBootstrapperProps> = ({
  desktopStudioElement,
}) => {
  const [phase, setPhase] = useState<BootstrapPhase>('booting');
  const [message, setMessage] = useState<string | null>(null);
  const [studioUnlocked, setStudioUnlocked] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    if ('serviceWorker' in navigator) {
      if (import.meta.env.DEV) {
        navigator.serviceWorker
          .getRegistrations()
          .then((regs) => Promise.all(regs.map((r) => r.unregister())))
          .catch(() => {});
      } else {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
      }
    }

    void runStudioBootstrapEnvironment({ signal: controller.signal }).then((result) => {
      if (cancelled || controller.signal.aborted) return;
      setPhase(result.phase);
      setMessage(result.message ?? null);
      if (result.phase === 'ready' || result.phase === 'degraded') {
        setStudioUnlocked(true);
      }
    });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  if (phase === 'failed') {
    return (
      <div
        role="alert"
        data-testid="studio-bootstrap-failed"
        className="min-h-screen flex items-center justify-center p-6 text-center"
      >
        <div className="max-w-md space-y-2">
          <h1 className="text-lg font-bold">راه‌اندازی استودیو ناموفق بود</h1>
          <p className="text-sm opacity-80">{message ?? 'BOOTSTRAP_FAILED'}</p>
          <button
            type="button"
            className="avp-btn avp-btn-primary"
            onClick={() => window.location.reload()}
          >
            تلاش دوباره
          </button>
        </div>
      </div>
    );
  }

  if (!studioUnlocked) {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="studio-bootstrap-booting"
        className="min-h-screen flex items-center justify-center text-sm"
      >
        در حال آماده‌سازی محیط استودیو…
      </div>
    );
  }

  return (
    <>
      {phase === 'degraded' && (
        <div
          role="status"
          aria-live="polite"
          data-testid="studio-bootstrap-degraded"
          className="sr-only"
        >
          {message ?? 'BOOTSTRAP_DEGRADED'}
        </div>
      )}
      {desktopStudioElement ?? null}
    </>
  );
};
