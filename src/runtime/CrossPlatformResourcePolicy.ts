import type { MemoryPressureLevel } from './memory/MemoryBudgetManager';

export interface CrossPlatformCapabilities {
  crossOriginIsolated: boolean;
  sharedArrayBufferAvailable: boolean;
  wasmSimdSupported: boolean;
  opfsSupported: boolean;
  webGpuSupported: boolean;
  hardwareConcurrency: number;
  deviceMemoryGb: number | null;
}

export interface ResourceTierProfile {
  tier: 'DESKTOP_STUDIO' | 'STANDARD_BROWSER' | 'CONSTRAINED_MOBILE';
  maxWasmWorkerThreads: number;
  maxCacheBytes: number;
  preferredChunkDurationSec: number;
}

export interface GracefulDegradationPlan {
  allowBackgroundWorkers: boolean;
  allowWebGpu: boolean;
  maxConcurrentTasks: number;
  disableWaveformSpectrogram: boolean;
  reason: string;
}

export function probeCrossPlatformCapabilities(): CrossPlatformCapabilities {
  const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;
  return {
    crossOriginIsolated: typeof globalThis !== 'undefined' && (globalThis as any).crossOriginIsolated === true,
    sharedArrayBufferAvailable: typeof SharedArrayBuffer !== 'undefined',
    wasmSimdSupported: typeof WebAssembly === 'object',
    opfsSupported: Boolean(nav?.storage?.getDirectory),
    webGpuSupported: Boolean(nav?.gpu),
    hardwareConcurrency: typeof nav?.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : 4,
    deviceMemoryGb: typeof nav?.deviceMemory === 'number' ? nav.deviceMemory : null,
  };
}

export function resolveResourceTierProfile(caps: CrossPlatformCapabilities): ResourceTierProfile {
  if (caps.hardwareConcurrency >= 6 && (caps.deviceMemoryGb === null || caps.deviceMemoryGb >= 4)) {
    return {
      tier: 'DESKTOP_STUDIO',
      maxWasmWorkerThreads: Math.min(4, caps.hardwareConcurrency),
      maxCacheBytes: 96 * 1024 * 1024,
      preferredChunkDurationSec: 25,
    };
  }
  if (caps.hardwareConcurrency >= 3) {
    return {
      tier: 'STANDARD_BROWSER',
      maxWasmWorkerThreads: 2,
      maxCacheBytes: 64 * 1024 * 1024,
      preferredChunkDurationSec: 20,
    };
  }
  return {
    tier: 'CONSTRAINED_MOBILE',
    maxWasmWorkerThreads: 1,
    maxCacheBytes: 32 * 1024 * 1024,
    preferredChunkDurationSec: 15,
  };
}

export function buildGracefulDegradationPlan(params: {
  profile: ResourceTierProfile;
  pressureLevel: MemoryPressureLevel;
}): GracefulDegradationPlan {
  if (params.pressureLevel === 'emergency' || params.pressureLevel === 'throttle') {
    return {
      allowBackgroundWorkers: false,
      allowWebGpu: false,
      maxConcurrentTasks: 1,
      disableWaveformSpectrogram: true,
      reason: `Memory pressure is ${params.pressureLevel}; degrading to single-task conservative mode.`,
    };
  }
  return {
    allowBackgroundWorkers: true,
    allowWebGpu: params.profile.tier === 'DESKTOP_STUDIO',
    maxConcurrentTasks: params.profile.tier === 'DESKTOP_STUDIO' ? 2 : 1,
    disableWaveformSpectrogram: false,
    reason: 'Normal resource envelope.',
  };
}
