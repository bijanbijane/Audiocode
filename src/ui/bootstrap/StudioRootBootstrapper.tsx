import React, { useEffect, useReducer, useState } from 'react';
import {
  DeviceTier,
  ResilientAiRuntimeManager,
} from '../../runtime/ResilientAiRuntime';
import {
  EmpiricalHardwareProfile,
  HardwareBenchmarkProfiler,
} from '../../runtime/HardwareBenchmarkProfiler';
import { CrashRecoveryAndSessionLock } from '../../runtime/CrashRecoveryAndSessionLock';
import { unregisterOwnedServiceWorkers } from '../../runtime/OwnedServiceWorker';
import {
  areProtectedActionsEnabled,
  createInitialBootstrapSnapshot,
  reduceBootstrapState,
  StudioBootstrapSnapshot,
} from './StudioBootstrapState';
import {
  durabilityLabel,
  probeAndRequestPersistentStorage,
  probeOpfsAvailability,
} from '../../runtime/BrowserStoragePersistence';

export { runStudioBootstrapEnvironment } from './StudioBootstrapEnvironment';
export type {
  StudioBootstrapEnvironmentOptions,
  StudioBootstrapEnvironmentResult,
} from './StudioBootstrapEnvironment';

export interface BootstrapDiagnosticSummary {
  readonly crossOriginIsolated: boolean;
  /**
   * True only when navigator.storage.persist was granted.
   * Named historically; does NOT mean OPFS is unavailable when false.
   */
  readonly opfsPersisted: boolean;
  /** Honest durability label for UI (fa). */
  readonly durabilityLabelFa: string;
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

interface StudioRootBootstrapperProps {
  /** Primary full-featured desktop/responsive studio view (defaults to root App workspace). */
  desktopStudioElement?: React.ReactElement;
  /** Optional hook for tests / parent gates on readiness. */
  onBootstrapChange?: (snapshot: StudioBootstrapSnapshot) => void;
}

/**
 * Adaptive Studio Root Bootstrapper
 * AC-08-007: state machine BOOTING|READY|DEGRADED|FAILED; protected actions gated.
 * AC-08-011: DEV unregisters only AudioCode-owned Service Workers.
 */
export const StudioRootBootstrapper: React.FC<StudioRootBootstrapperProps> = ({
  desktopStudioElement,
  onBootstrapChange,
}) => {
  const [snapshot, dispatch] = useReducer(
    reduceBootstrapState,
    undefined,
    createInitialBootstrapSnapshot,
  );
  const [diagnostics, setDiagnostics] = useState<BootstrapDiagnosticSummary | null>(null);

  useEffect(() => {
    onBootstrapChange?.(snapshot);
  }, [snapshot, onBootstrapChange]);

  useEffect(() => {
    let cancelled = false;

    async function bootstrapEnvironment() {
      dispatch({ type: 'START' });

      if ('serviceWorker' in navigator) {
        if (import.meta.env.DEV) {
          // AC-08-011: never origin-wide unregister-all.
          try {
            await unregisterOwnedServiceWorkers(() => navigator.serviceWorker.getRegistrations());
          } catch {
            /* ignore */
          }
        } else {
          navigator.serviceWorker.register('/sw.js').catch(() => {});
        }
      }

      // Classify persist vs OPFS honestly: missing API is NOT a grant.
      const opfsProbe = await probeOpfsAvailability();
      const persistOutcome = await probeAndRequestPersistentStorage({
        opfsAvailable: opfsProbe.available,
      });
      const persistOk = persistOutcome.persistGranted;
      if (cancelled) return;
      dispatch({ type: 'PERSIST', ok: persistOk });

      try {
        const crashLock = new CrashRecoveryAndSessionLock();
        await crashLock.inspectCrashRecovery('proj_persian_studio_default');
        if (cancelled) return;
        dispatch({ type: 'RECOVERY', ok: true });
      } catch (err) {
        if (cancelled) return;
        dispatch({
          type: 'RECOVERY',
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
        return;
      }

      try {
        const runtimeMgr = new ResilientAiRuntimeManager();
        const cap = await runtimeMgr.detectCapabilityTier();
        const profile = await HardwareBenchmarkProfiler.runEmpiricalCalibration(
          cap.tier,
          cap.recommendedBackend,
        );
        if (cancelled) return;
        setDiagnostics({
          crossOriginIsolated: Boolean(globalThis.crossOriginIsolated),
          opfsPersisted: persistOk,
          durabilityLabelFa: durabilityLabel({
            locale: 'fa',
            guarantee: persistOutcome.durabilityGuarantee,
          }),
          dirtyRecoveryDetected: false,
          hardwareProfile: profile,
          resolvedTier: resolveEffectiveDeviceTier(
            cap.tier,
            typeof window !== 'undefined' ? window.location.search : '',
          ),
          maxSafeRamMb: profile.maxSafeFileDurationMinutes * 4,
        });
        dispatch({ type: 'CALIBRATION', ok: true });
      } catch (err) {
        if (cancelled) return;
        dispatch({
          type: 'CALIBRATION',
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    void bootstrapEnvironment();
    return () => {
      cancelled = true;
    };
  }, []);

  const protectedReady = areProtectedActionsEnabled(snapshot);

  if (snapshot.phase === 'BOOTING') {
    return (
      <div data-testid="studio-bootstrap-booting" role="status" aria-live="polite">
        در حال آماده‌سازی محیط محلی استودیو…
      </div>
    );
  }

  if (snapshot.phase === 'FAILED') {
    return (
      <div data-testid="studio-bootstrap-failed" role="alert">
        راه‌اندازی استودیو ناموفق بود: {snapshot.errorMessage ?? snapshot.errorCode}
      </div>
    );
  }

  if (!desktopStudioElement) {
    return null;
  }

  return (
    <div
      data-testid="studio-bootstrap-ready"
      data-bootstrap-phase={snapshot.phase}
      data-protected-actions={protectedReady ? 'enabled' : 'disabled'}
      data-calibration={diagnostics ? 'ok' : 'degraded'}
    >
      {desktopStudioElement}
    </div>
  );
};
