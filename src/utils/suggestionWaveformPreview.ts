import type {
  AudioAsset,
  PersianWordToken,
  RecommendationActionMode,
  SmartRecommendation,
  Track,
} from '../contracts/v1_2';
import { flicksToSeconds } from '../engine/timebase';

export interface WaveformMiniBin {
  peak: number;
  rms: number;
  inCutRange?: boolean;
  isRoomTone?: boolean;
}

export interface SuggestionImpactPreview {
  beforeBins: WaveformMiniBin[];
  afterBins: WaveformMiniBin[];
  cutStartSec: number;
  cutEndSec: number;
  cutDurationSec: number;
  savedDurationSec: number;
  cutStartRatio: number;
  cutEndRatio: number;
  afterFillRatio: number;
  spliceRatio: number;
  effectiveMode: RecommendationActionMode;
}

export function buildSuggestionImpactPreview(params: {
  recommendation: SmartRecommendation;
  tracks: Track[];
  assets: Record<string, AudioAsset>;
  pcmSources?: Record<string, Float32Array>;
  tokens: PersianWordToken[];
  sampleRate: number;
  binCount?: number;
}): SuggestionImpactPreview {
  const { recommendation, tracks, pcmSources, sampleRate, binCount = 84 } = params;
  const cutStartSec = Math.max(0, flicksToSeconds(recommendation.range.startFlicks));
  const cutEndSec = Math.max(cutStartSec + 0.05, flicksToSeconds(recommendation.range.endFlicks));
  const cutDurationSec = cutEndSec - cutStartSec;

  const padSec = Math.max(0.45, cutDurationSec * 1.1);
  const winStartSec = Math.max(0, cutStartSec - padSec);
  const winEndSec = cutEndSec + padSec;
  const winDurSec = Math.max(0.2, winEndSec - winStartSec);

  const track = tracks.find((t) => t.id === recommendation.trackId) ?? tracks[0];
  const assetId = track?.clips[0]?.assetId;
  const pcm = assetId ? pcmSources?.[assetId] : undefined;

  const beforeBins: WaveformMiniBin[] = [];
  for (let i = 0; i < binCount; i++) {
    const t0 = winStartSec + (i / binCount) * winDurSec;
    const t1 = winStartSec + ((i + 1) / binCount) * winDurSec;
    let peak = 0;
    let sqSum = 0;
    let count = 0;
    if (pcm && pcm.length > 0 && sampleRate > 0) {
      const s0 = Math.max(0, Math.floor(t0 * sampleRate));
      const s1 = Math.min(pcm.length, Math.max(s0 + 1, Math.floor(t1 * sampleRate)));
      const step = Math.max(1, Math.floor((s1 - s0) / 32));
      for (let s = s0; s < s1; s += step) {
        const v = Math.abs(pcm[s]);
        if (v > peak) peak = v;
        sqSum += v * v;
        count++;
      }
    } else {
      const mid = (t0 + t1) * 0.5;
      const inCut = mid >= cutStartSec && mid <= cutEndSec;
      peak = inCut ? 0.14 : 0.48 + 0.25 * Math.abs(Math.sin(i * 0.55));
      sqSum = peak * peak * 0.6;
      count = 1;
    }
    const rms = count > 0 ? Math.sqrt(sqSum / count) : 0;
    const mid = (t0 + t1) * 0.5;
    beforeBins.push({
      peak: Math.min(1, Math.max(0.04, peak)),
      rms: Math.min(1, rms),
      inCutRange: mid >= cutStartSec && mid <= cutEndSec,
    });
  }

  const cutStartRatio = Math.max(0, Math.min(1, (cutStartSec - winStartSec) / winDurSec));
  const cutEndRatio = Math.max(cutStartRatio, Math.min(1, (cutEndSec - winStartSec) / winDurSec));
  const effectiveMode = recommendation.recommendedMode;

  let afterBins: WaveformMiniBin[];
  let afterFillRatio = 1;
  let spliceRatio = cutStartRatio;

  if (effectiveMode === 'sync-locked-ripple-cut') {
    afterBins = beforeBins.filter((b) => !b.inCutRange);
    afterFillRatio = beforeBins.length > 0 ? afterBins.length / beforeBins.length : 1;
    spliceRatio = cutStartRatio;
  } else {
    afterBins = beforeBins.map((b) =>
      b.inCutRange ? { peak: 0.04, rms: 0.02, inCutRange: true } : b,
    );
    afterFillRatio = 1;
    spliceRatio = cutStartRatio;
  }

  return {
    beforeBins,
    afterBins,
    cutStartSec,
    cutEndSec,
    cutDurationSec,
    savedDurationSec: effectiveMode === 'sync-locked-ripple-cut' ? cutDurationSec : 0,
    cutStartRatio,
    cutEndRatio,
    afterFillRatio,
    spliceRatio,
    effectiveMode,
  };
}
