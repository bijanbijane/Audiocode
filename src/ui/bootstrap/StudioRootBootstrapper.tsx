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
  const [, setBootstrapSummary] = useState<BootstrapDiagnosticSummary | null>(null);

  useEffect(() => {
    let active = true;

    async function bootstrapEnvironment() {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
      }

      let opfsPersisted = false;
      if (navigator.storage && navigator.storage.persist) {
        try {
          opfsPersisted = await navigator.storage.persist();
        } catch {
          opfsPersisted = false;
        }
      }

      const crashLock = new CrashRecoveryAndSessionLock();
      const recoveryInspection = await crashLock.inspectCrashRecovery('proj_persian_studio_default');
      const dirtyRecoveryDetected = recoveryInspection.status === 'RECOVERY_AVAILABLE';

      const runtimeMgr = new ResilientAiRuntimeManager();
      const cap = await runtimeMgr.detectCapabilityTier();
      const hwProfile = await HardwareBenchmarkProfiler.runEmpiricalCalibration(
        cap.tier,
        cap.recommendedBackend,
      );

      const searchStr = typeof window !== 'undefined' ? window.location.search : '';
      const resolvedTier = resolveEffectiveDeviceTier(cap.tier, searchStr);

      if (active) {
        setBootstrapSummary({
          crossOriginIsolated:
            typeof window !== 'undefined' ? Boolean(window.crossOriginIsolated) : false,
          opfsPersisted,
          dirtyRecoveryDetected,
          hardwareProfile: hwProfile,
          resolvedTier,
          maxSafeRamMb: cap.maxWasmMemoryMb,
        });
      }
    }

    void bootstrapEnvironment();
    return () => {
      active = false;
    };
  }, []);

  if (desktopStudioElement) {
    return <>{desktopStudioElement}</>;
  }

  return null;
};
