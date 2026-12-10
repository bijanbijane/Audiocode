import type { StereoChannelInspection } from './CoreAsrContracts';

export type MultichannelPolicyId =
  | 'MONO_PASSTHROUGH'
  | 'STEREO_PHASE_OR_DOMINANT'
  | 'MULTI_DOMINANT_ENERGY'
  | 'MULTI_UNKNOWN_LAYOUT_WARN';

export interface MultichannelPolicyDecision {
  readonly policyId: MultichannelPolicyId;
  readonly selectedChannelIndex: number;
  readonly channelCount: number;
  readonly warningFa: string | null;
  readonly warningEn: string | null;
  /** True when speech may exist outside ch0/ch1 and must not be silently dropped. */
  readonly preserveAllChannelsUntilSelect: boolean;
}

function rms(channel: Float32Array): number {
  if (channel.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < channel.length; i++) {
    const v = channel[i];
    if (Number.isFinite(v)) sum += v * v;
  }
  return Math.sqrt(sum / channel.length);
}

/**
 * AC-07-004: layout-aware channel selection.
 * For >2ch, pick the highest-energy channel (speech-preserving) instead of
 * relying only on the L/R phase guard of the first pair.
 */
export function decideMultichannelPolicy(params: {
  readonly channelCount: number;
  readonly channelWindows?: ReadonlyArray<Float32Array>;
  readonly stereoInspection?: StereoChannelInspection;
}): MultichannelPolicyDecision {
  const n = Math.max(1, params.channelCount);
  if (n === 1) {
    return {
      policyId: 'MONO_PASSTHROUGH',
      selectedChannelIndex: 0,
      channelCount: 1,
      warningFa: null,
      warningEn: null,
      preserveAllChannelsUntilSelect: false,
    };
  }

  if (n === 2) {
    const preferLeft =
      !params.stereoInspection ||
      params.stereoInspection.leftRmsDb >= params.stereoInspection.rightRmsDb;
    return {
      policyId: 'STEREO_PHASE_OR_DOMINANT',
      selectedChannelIndex: preferLeft ? 0 : 1,
      channelCount: 2,
      warningFa: null,
      warningEn: null,
      preserveAllChannelsUntilSelect: false,
    };
  }

  const windows = params.channelWindows;
  if (windows && windows.length >= n) {
    let bestIdx = 0;
    let bestRms = -1;
    for (let c = 0; c < n; c++) {
      const r = rms(windows[c]);
      if (r > bestRms) {
        bestRms = r;
        bestIdx = c;
      }
    }
    return {
      policyId: 'MULTI_DOMINANT_ENERGY',
      selectedChannelIndex: bestIdx,
      channelCount: n,
      warningFa:
        bestIdx > 1
          ? `گفتار روی کانال ${bestIdx + 1} تشخیص داده شد؛ جفت اول ممکن است سکوت/ضدفاز باشد.`
          : null,
      warningEn:
        bestIdx > 1
          ? `Speech energy peaked on channel ${bestIdx + 1}; first pair may be silent/anti-phase.`
          : null,
      preserveAllChannelsUntilSelect: true,
    };
  }

  return {
    policyId: 'MULTI_UNKNOWN_LAYOUT_WARN',
    selectedChannelIndex: 0,
    channelCount: n,
    warningFa: 'چیدمان چندکاناله ناشناخته است؛ کانال گفتار را صریحاً انتخاب کنید.',
    warningEn: 'Unknown multichannel layout; explicitly select the speech channel.',
    preserveAllChannelsUntilSelect: true,
  };
}

export function downmixWithMultichannelPolicy(
  planar: readonly Float32Array[],
  frameCount: number,
  decision: MultichannelPolicyDecision,
  stereoInspection: StereoChannelInspection | undefined,
  outMono: Float32Array,
): void {
  if (planar.length === 1 || decision.policyId === 'MONO_PASSTHROUGH') {
    const ch0 = planar[0];
    for (let i = 0; i < frameCount; i++) {
      const v = ch0[i];
      outMono[i] = Number.isFinite(v) ? v : 0;
    }
    return;
  }

  if (decision.policyId === 'MULTI_DOMINANT_ENERGY' || decision.policyId === 'MULTI_UNKNOWN_LAYOUT_WARN') {
    const src = planar[Math.min(decision.selectedChannelIndex, planar.length - 1)];
    for (let i = 0; i < frameCount; i++) {
      const v = src[i];
      outMono[i] = Number.isFinite(v) ? v : 0;
    }
    return;
  }

  // Stereo path: reuse phase/dominant when provided.
  const left = planar[0];
  const right = planar[1] ?? planar[0];
  if (
    stereoInspection &&
    (stereoInspection.policyApplied === 'LEFT_PRIMARY_PHASE_GUARD' ||
      stereoInspection.policyApplied === 'DOMINANT_ACTIVE_CHANNEL')
  ) {
    const preferLeft = stereoInspection.leftRmsDb >= stereoInspection.rightRmsDb;
    const active = preferLeft ? left : right;
    for (let i = 0; i < frameCount; i++) {
      const v = active[i];
      outMono[i] = Number.isFinite(v) ? v : 0;
    }
    return;
  }
  for (let i = 0; i < frameCount; i++) {
    const l = Number.isFinite(left[i]) ? left[i] : 0;
    const r = Number.isFinite(right[i]) ? right[i] : 0;
    outMono[i] = (l + r) * 0.5;
  }
}
