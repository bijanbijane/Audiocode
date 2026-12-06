import React, { useEffect } from 'react';
import {
  DeviceTier,
  ResilientAiRuntimeManager,
} from '../../runtime/ResilientAiRuntime';
import {
  EmpiricalHardwareProfile,
  HardwareBenchmarkProfiler,
} from '../../runtime/HardwareBenchmarkProfiler';
import { CrashRecoveryAndSessionLock } from '../../runtime/CrashRecoveryAndSessionLock';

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

interface StudioRootBootstrapperProps {
  /** Primary full-featured desktop/responsive studio view (defaults to root App workspace). */
  desktopStudioElement?: React.ReactElement;
}

/**
 * Adaptive Studio Root Bootstrapper
 * Initializes Service Worker registration, OPFS persistence request, crash recovery checks,
 * and runtime capability calibration before mounting the unified responsive workspace (`<App />`).
 */
export const StudioRootBootstrapper: React.FC<StudioRootBootstrapperProps> = ({
  desktopStudioElement,
}) => {
  useEffect(() => {
    async function bootstrapEnvironment() {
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

      if (navigator.storage && navigator.storage.persist) {
        try {
          await navigator.storage.persist();
        } catch {
          // Ignore storage persistence denial
        }
      }

      const crashLock = new CrashRecoveryAndSessionLock();
      await crashLock.inspectCrashRecovery('proj_persian_studio_default');

      const runtimeMgr = new ResilientAiRuntimeManager();
      const cap = await runtimeMgr.detectCapabilityTier();
      await HardwareBenchmarkProfiler.runEmpiricalCalibration(
        cap.tier,
        cap.recommendedBackend,
      );
    }

    void bootstrapEnvironment();
  }, []);

  if (desktopStudioElement) {
    return <>{desktopStudioElement}</>;
  }

  return null;
};
