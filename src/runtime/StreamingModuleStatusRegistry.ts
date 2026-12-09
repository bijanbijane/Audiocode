/**
 * AC-02-009 — Machine-readable maturity for streaming/worklet/timeline modules.
 * Unconnected modules must not be advertised as production Studio defaults.
 */

export type ModuleMaturity = 'production' | 'experimental' | 'unconnected';

export interface StreamingModuleStatus {
  readonly moduleId: string;
  readonly path: string;
  readonly maturity: ModuleMaturity;
  readonly studioDefault: boolean;
  readonly notes: string;
}

export const STREAMING_MODULE_STATUS_REGISTRY: readonly StreamingModuleStatus[] = [
  {
    moduleId: 'studio-browser-onnx-asr',
    path: 'src/asr-core/BrowserOnnxAsrRuntimeAdapter.ts',
    maturity: 'production',
    studioDefault: true,
    notes: 'Authoritative Studio browser ASR path.',
  },
  {
    moduleId: 'playback-worklet',
    path: 'src/audio-engine/playback.worklet.ts',
    maturity: 'unconnected',
    studioDefault: false,
    notes: 'AudioWorklet implementation exists but is not imported by App.tsx Studio default path.',
  },
  {
    moduleId: 'streaming-live-persian-asr',
    path: 'src/ai-engine/asr/StreamingLivePersianAsrEngine.ts',
    maturity: 'experimental',
    studioDefault: false,
    notes: 'Causal streaming research path; not Studio default.',
  },
  {
    moduleId: 'realtime-streaming-asr-engine',
    path: 'src/ai-engine/asr/RealTimeStreamingAsrEngine.ts',
    maturity: 'experimental',
    studioDefault: false,
    notes: 'Lab/streaming registry; quarantined from Studio default claims.',
  },
  {
    moduleId: 'shared-ring-buffer',
    path: 'src/audio-engine/SharedRingBuffer.ts',
    maturity: 'unconnected',
    studioDefault: false,
    notes: 'Ring buffer for worklet path; not Studio App default until worklet is connected.',
  },
] as const;

export function listUnconnectedOrExperimentalModules(): readonly StreamingModuleStatus[] {
  return STREAMING_MODULE_STATUS_REGISTRY.filter((m) => m.maturity !== 'production' || !m.studioDefault);
}

export function assertNoUnconnectedModuleClaimedProduction(
  modules: readonly StreamingModuleStatus[] = STREAMING_MODULE_STATUS_REGISTRY,
): void {
  for (const m of modules) {
    if (m.maturity === 'unconnected' && m.studioDefault) {
      throw new Error(`UNCONNECTED_MODULE_CLAIMED_PRODUCTION: ${m.moduleId}`);
    }
  }
}
