export type DeviceTier = 'MOBILE_COMPANION' | 'TABLET_STUDIO' | 'DESKTOP_STUDIO';

export type ResilienceMode = 'FULL_LOCAL' | 'LOW_POWER_SLICED' | 'SAFE_DEGRADED';

export interface DeviceCapabilitySummary {
  readonly tier: DeviceTier;
  readonly hardwareConcurrency: number;
  readonly estimatedMemoryBudgetBytes: number;
  readonly resilienceMode: ResilienceMode;
}

export function detectDeviceTier(hardwareConcurrencyOverride?: number): DeviceTier {
  const cores =
    hardwareConcurrencyOverride ??
    (typeof navigator !== 'undefined' && navigator.hardwareConcurrency
      ? navigator.hardwareConcurrency
      : 4);
  if (cores >= 8) return 'DESKTOP_STUDIO';
  if (cores >= 4) return 'TABLET_STUDIO';
  return 'MOBILE_COMPANION';
}
