/**
 * Pure, deterministic Waveform Canvas math, DSP visualization & interaction helpers.
 * Decoupled from DOM/Canvas2D for fast unit verification via node:test.
 */

import type { AudioAsset, TimelineClip, Track } from '../contracts/v1_2';
import type { WaveformSelectionState } from '../components/AuditionTransportBar';

export interface RulerTick {
  readonly sec: number;
  readonly x: number;
  readonly label: string;
  readonly isMajor: boolean;
}

/**
 * Converts a CSS hex/rgb/rgba color into rgba(r, g, b, alpha) safely.
 */
export function colorWithAlpha(cssColor: string, alpha: number): string {
  const safeAlpha = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 1));
  const raw = cssColor.trim();
  if (raw.startsWith('#')) {
    const hex = raw.slice(1);
    if (hex.length === 3) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
      }
    } else if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
      }
    }
  }
  const rgbMatch = raw.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    return `rgba(${rgbMatch[1]}, ${rgbMatch[2]}, ${rgbMatch[3]}, ${safeAlpha})`;
  }
  return raw;
}

/**
 * Computes safe viewport bounds [viewStartSec, viewStartSec + visibleSec].
 * Preserves manual panning when zoomed in instead of rigidly locking to playhead.
 */
export function computeWaveformViewport(params: {
  readonly totalDurationSec: number;
  readonly zoom: number;
  readonly manualViewStartSec: number;
}): {
  readonly safeTotalSec: number;
  readonly visibleSec: number;
  readonly viewStartSec: number;
  readonly maxViewStartSec: number;
} {
  const safeTotalSec = Math.max(0.5, Number.isFinite(params.totalDurationSec) ? params.totalDurationSec : 0.5);
  const safeZoom = Math.max(1, Number.isFinite(params.zoom) ? params.zoom : 1);
  const visibleSec = safeTotalSec / safeZoom;
  const maxViewStartSec = Math.max(0, safeTotalSec - visibleSec);
  const viewStartSec =
    safeZoom <= 1.001
      ? 0
      : Math.max(0, Math.min(maxViewStartSec, Number.isFinite(params.manualViewStartSec) ? params.manualViewStartSec : 0));
  return {
    safeTotalSec,
    visibleSec,
    viewStartSec,
    maxViewStartSec,
  };
}

/**
 * Computes new viewStartSec when zooming so the timestamp under the cursor stays visually anchored.
 */
export function computeCursorAnchoredZoomViewStart(params: {
  readonly oldViewStartSec: number;
  readonly oldZoom: number;
  readonly nextZoom: number;
  readonly anchorRatio: number; // 0..1 across canvas width
  readonly totalDurationSec: number;
}): number {
  const safeTotalSec = Math.max(0.5, params.totalDurationSec);
  const ratio = Math.max(0, Math.min(1, params.anchorRatio));
  const oldVisibleSec = safeTotalSec / Math.max(1, params.oldZoom);
  const anchorSec = params.oldViewStartSec + ratio * oldVisibleSec;
  const nextVisibleSec = safeTotalSec / Math.max(1, params.nextZoom);
  const maxStart = Math.max(0, safeTotalSec - nextVisibleSec);
  return Math.max(0, Math.min(maxStart, anchorSec - ratio * nextVisibleSec));
}

/**
 * Gently pans viewport only if playhead moves outside the visible bounds during playback.
 */
export function followPlayheadViewportStart(params: {
  readonly currentViewStartSec: number;
  readonly playheadSec: number;
  readonly visibleSec: number;
  readonly totalDurationSec: number;
}): number {
  const safeTotal = Math.max(0.5, params.totalDurationSec);
  const maxStart = Math.max(0, safeTotal - params.visibleSec);
  if (maxStart <= 0.0001) return 0;

  const viewEnd = params.currentViewStartSec + params.visibleSec;
  if (params.playheadSec >= params.currentViewStartSec && params.playheadSec <= viewEnd - params.visibleSec * 0.06) {
    return Math.max(0, Math.min(maxStart, params.currentViewStartSec));
  }
  // Place playhead around 20% from start edge when advancing into next page
  return Math.max(0, Math.min(maxStart, params.playheadSec - params.visibleSec * 0.2));
}

/**
 * Formats seconds for timeline ruler ticks cleanly (e.g., 0:00, 0:05.5, 05:10, 1:02:00).
 */
export function formatRulerTimeLabel(sec: number, showDecimals: boolean, persianDigits = false): string {
  const clamped = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const totalTenths = Math.round(clamped * 10);
  const wholeSec = Math.floor(totalTenths / 10);
  const tenths = totalTenths % 10;
  const hours = Math.floor(wholeSec / 3600);
  const mins = Math.floor((wholeSec % 3600) / 60);
  const secs = wholeSec % 60;

  if (hours > 0) {
    const raw = `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    return persianDigits ? raw.replace(/\d/g, (digit) => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]) : raw;
  }
  const base = `${mins}:${String(secs).padStart(2, '0')}`;
  const raw = showDecimals && tenths > 0 ? `${base}.${tenths}` : base;
  return persianDigits ? raw.replace(/\d/g, (digit) => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]) : raw;
}

/**
 * Generates collision-free, floating-point-exact ruler ticks using minimum pixel spacing.
 */
export function computeRulerTicks(
  viewStartSec: number,
  visibleSec: number,
  widthPx: number,
  minLabelSpacingPx = 62,
  persianDigits = false,
): RulerTick[] {
  if (!Number.isFinite(visibleSec) || visibleSec <= 0 || !Number.isFinite(widthPx) || widthPx <= 0) {
    return [];
  }
  const candidateSteps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  const maxLabels = Math.max(2, Math.floor(widthPx / Math.max(32, minLabelSpacingPx)));
  const minStepNeeded = visibleSec / maxLabels;
  const tickStep =
    candidateSteps.find((s) => s >= minStepNeeded) ?? candidateSteps[candidateSteps.length - 1];

  const showDecimals = tickStep < 1;
  const firstIdx = Math.ceil((viewStartSec - 1e-6) / tickStep);
  const lastIdx = Math.floor((viewStartSec + visibleSec + 1e-6) / tickStep);
  const ticks: RulerTick[] = [];

  for (let idx = firstIdx; idx <= lastIdx; idx++) {
    const sec = Number((idx * tickStep).toFixed(3));
    const x = ((sec - viewStartSec) / visibleSec) * widthPx;
    if (x < -1 || x > widthPx + 1) continue;
    ticks.push({
      sec,
      x,
      label: formatRulerTimeLabel(sec, showDecimals, persianDigits),
      isMajor: true,
    });
  }
  return ticks;
}

/**
 * Determines whether a track is actually audible considering both Mute and Solo across all tracks.
 */
export function isTrackAudible(track: Track, allTracks: readonly Track[]): boolean {
  if (track.muted) return false;
  const anySolo = allTracks.some((t) => t.solo);
  if (anySolo && !track.solo) return false;
  return true;
}

/**
 * Computes visual waveform amplitude scale honoring clip mute, track+clip gainDb, and fadeIn/fadeOut envelopes.
 */
export function computeClipVisualGainMultiplier(params: {
  readonly clip: Pick<TimelineClip, 'muted' | 'gainDb' | 'fadeInMs' | 'fadeOutMs'>;
  readonly trackGainDb: number;
  readonly relSecInClip: number;
  readonly clipDurationSec: number;
}): number {
  const { clip, trackGainDb, relSecInClip, clipDurationSec } = params;
  if (clip.muted) return 0.14;

  const totalDb = (Number.isFinite(trackGainDb) ? trackGainDb : 0) + (Number.isFinite(clip.gainDb) ? clip.gainDb : 0);
  const dbScale = Math.max(0.12, Math.min(2.2, Math.pow(10, totalDb / 20)));

  let fadeGain = 1;
  const fadeInSec = Math.max(0, (clip.fadeInMs || 0) / 1000);
  const fadeOutSec = Math.max(0, (clip.fadeOutMs || 0) / 1000);
  if (fadeInSec > 0.001 && relSecInClip < fadeInSec) {
    fadeGain = Math.min(fadeGain, Math.max(0.05, relSecInClip / fadeInSec));
  }
  if (fadeOutSec > 0.001 && clipDurationSec - relSecInClip < fadeOutSec) {
    fadeGain = Math.min(fadeGain, Math.max(0.05, (clipDurationSec - relSecInClip) / fadeOutSec));
  }
  return dbScale * fadeGain;
}

/**
 * Pixel-based hit-test for selection start/end trim handles.
 * Picks the closer handle if both fall within tolerance on narrow selections.
 */
export function hitTestSelectionTrimHandle(params: {
  readonly pointerX: number;
  readonly selectedRangeSec: WaveformSelectionState | null;
  readonly viewStartSec: number;
  readonly visibleSec: number;
  readonly widthPx: number;
  readonly tolerancePx?: number;
}): 'start' | 'end' | null {
  const { selectedRangeSec, pointerX, viewStartSec, visibleSec, widthPx } = params;
  if (!selectedRangeSec || visibleSec <= 0 || widthPx <= 0) return null;
  const tol = params.tolerancePx ?? 7;
  const sx0 = ((selectedRangeSec.startSec - viewStartSec) / visibleSec) * widthPx;
  const sx1 = ((selectedRangeSec.endSec - viewStartSec) / visibleSec) * widthPx;
  const dStart = Math.abs(pointerX - sx0);
  const dEnd = Math.abs(pointerX - sx1);
  if (dStart > tol && dEnd > tol) return null;
  if (dStart <= tol && dEnd <= tol) {
    return dStart <= dEnd ? 'start' : 'end';
  }
  return dStart <= tol ? 'start' : 'end';
}

/**
 * Computes Hann-windowed log-band spectral magnitudes (0..1) around a sample index,
 * safely clamping near clip boundaries without dropping edge columns.
 */
export function computeHannSpectralColumn(params: {
  readonly pcm: Float32Array;
  readonly centerSample: number;
  readonly sampleRate: number;
  readonly bands?: number;
  readonly windowSize?: number;
}): Float32Array {
  const bands = params.bands ?? 12;
  const win = params.windowSize ?? 128;
  const out = new Float32Array(bands);
  const { pcm, centerSample, sampleRate } = params;
  if (pcm.length === 0 || sampleRate <= 0) return out;

  const startSample = Math.max(0, Math.min(pcm.length - 1, centerSample - (win >> 1)));
  for (let b = 0; b < bands; b++) {
    const hz = 140 * Math.pow(6800 / 140, b / Math.max(1, bands - 1));
    const w = (2 * Math.PI * hz) / sampleRate;
    let re = 0;
    let im = 0;
    let weightSum = 0;
    for (let n = 0; n < win; n += 2) {
      const idx = startSample + n;
      if (idx >= pcm.length) break;
      const hann = 0.5 * (1 - Math.cos((2 * Math.PI * n) / Math.max(1, win - 1)));
      const s = pcm[idx] * hann;
      re += s * Math.cos(w * n);
      im += s * Math.sin(w * n);
      weightSum += hann;
    }
    const norm = Math.max(1e-4, weightSum);
    const mag = Math.sqrt(re * re + im * im) / norm;
    out[b] = Math.min(1, Math.log1p(mag * 18) / 2.2);
  }
  return out;
}

/**
 * Validates whether an AudioAsset can supply peak pyramid data for a clip.
 */
export function hasRenderablePeakLevel(asset: AudioAsset | undefined): boolean {
  return Boolean(asset && asset.peakPyramid && asset.peakPyramid.levels.length > 0);
}
