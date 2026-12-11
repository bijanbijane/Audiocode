/**
 * AC-13-006 — Long-form PCM must stay windowed/lazy by default.
 * Full Float32Array materialization only under an explicit short-clip ceiling.
 */
export const SHORT_CLIP_FULL_PCM_MAX_SAMPLES = 16_000 * 120; // 2 minutes @ 16 kHz

export interface LazyPcmPlan {
  readonly mode: 'FULL_RESIDENT' | 'WINDOWED_LAZY';
  readonly exactSampleCount: number;
  readonly maxResidentSamples: number;
  readonly reason: string;
}

export function planPcmMaterialization(exactSampleCount: number): LazyPcmPlan {
  if (!Number.isFinite(exactSampleCount) || exactSampleCount <= 0) {
    return {
      mode: 'WINDOWED_LAZY',
      exactSampleCount: 0,
      maxResidentSamples: 0,
      reason: 'EMPTY_OR_UNKNOWN',
    };
  }
  if (exactSampleCount <= SHORT_CLIP_FULL_PCM_MAX_SAMPLES) {
    return {
      mode: 'FULL_RESIDENT',
      exactSampleCount,
      maxResidentSamples: exactSampleCount,
      reason: 'SHORT_CLIP_UNDER_CEILING',
    };
  }
  return {
    mode: 'WINDOWED_LAZY',
    exactSampleCount,
    maxResidentSamples: SHORT_CLIP_FULL_PCM_MAX_SAMPLES,
    reason: 'LONG_FORM_REQUIRES_WINDOWED_READER',
  };
}

export function assertNoFullLongFormMaterialize(exactSampleCount: number, materializedLength: number): void {
  const plan = planPcmMaterialization(exactSampleCount);
  if (plan.mode === 'WINDOWED_LAZY' && materializedLength >= exactSampleCount && exactSampleCount > SHORT_CLIP_FULL_PCM_MAX_SAMPLES) {
    throw new Error('LONG_FORM_FULL_PCM_MATERIALIZED');
  }
}
