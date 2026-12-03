import type { TimelineClip, Track } from '../contracts/v1_2';

export interface WaveformViewportState {
  safeTotalSec: number;
  visibleSec: number;
  maxViewStartSec: number;
  viewStartSec: number;
}

export function computeWaveformViewport(params: {
  totalDurationSec: number;
  zoom: number;
  manualViewStartSec: number;
}): WaveformViewportState {
  const safeTotalSec = Math.max(0.1, Number.isFinite(params.totalDurationSec) ? params.totalDurationSec : 1);
  const safeZoom = Math.max(1, Number.isFinite(params.zoom) ? params.zoom : 1);
  const visibleSec = safeTotalSec / safeZoom;
  const maxViewStartSec = Math.max(0, safeTotalSec - visibleSec);
  const viewStartSec = Math.max(0, Math.min(maxViewStartSec, params.manualViewStartSec || 0));
  return { safeTotalSec, visibleSec, maxViewStartSec, viewStartSec };
}

export function followPlayheadViewportStart(params: {
  currentViewStartSec: number;
  playheadSec: number;
  visibleSec: number;
  totalDurationSec: number;
}): number {
  const { currentViewStartSec, playheadSec, visibleSec, totalDurationSec } = params;
  const maxStart = Math.max(0, totalDurationSec - visibleSec);
  if (playheadSec < currentViewStartSec) {
    return Math.max(0, playheadSec - visibleSec * 0.15);
  }
  if (playheadSec > currentViewStartSec + visibleSec * 0.92) {
    return Math.min(maxStart, playheadSec - visibleSec * 0.2);
  }
  return currentViewStartSec;
}

export function computeCursorAnchoredZoomViewStart(params: {
  oldViewStartSec: number;
  oldZoom: number;
  nextZoom: number;
  anchorRatio: number;
  totalDurationSec: number;
}): number {
  const safeTotal = Math.max(0.1, params.totalDurationSec);
  const oldVis = safeTotal / Math.max(1, params.oldZoom);
  const newVis = safeTotal / Math.max(1, params.nextZoom);
  const anchorSec = params.oldViewStartSec + params.anchorRatio * oldVis;
  const nextStart = anchorSec - params.anchorRatio * newVis;
  const maxStart = Math.max(0, safeTotal - newVis);
  return Math.max(0, Math.min(maxStart, nextStart));
}

export function formatRulerTimeLabel(sec: number, _precise?: boolean): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  if (mins > 0) {
    return `${mins}:${rem.toFixed(rem % 1 === 0 ? 0 : 1).padStart(rem % 1 === 0 ? 2 : 4, '0')}`;
  }
  return `${rem.toFixed(rem < 10 && rem % 1 !== 0 ? 1 : 0)}s`;
}

export function computeRulerTicks(
  viewStartSec: number,
  visibleSec: number,
  widthPx: number,
  minSpacingPx = 64,
): Array<{ sec: number; x: number; label: string }> {
  if (visibleSec <= 0 || widthPx <= 0) return [];
  const maxTicks = Math.max(2, Math.floor(widthPx / Math.max(24, minSpacingPx)));
  const rawStep = visibleSec / maxTicks;
  const niceSteps = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  const step = niceSteps.find((s) => s >= rawStep) ?? Math.ceil(rawStep / 60) * 60;
  const firstTick = Math.ceil(viewStartSec / step) * step;
  const ticks: Array<{ sec: number; x: number; label: string }> = [];
  for (let sec = firstTick; sec <= viewStartSec + visibleSec + 1e-6; sec += step) {
    const x = ((sec - viewStartSec) / visibleSec) * widthPx;
    ticks.push({ sec, x, label: formatRulerTimeLabel(sec) });
  }
  return ticks;
}

export function hitTestSelectionTrimHandle(params: {
  pointerX: number;
  selectedRangeSec: { startSec: number; endSec: number } | null;
  viewStartSec: number;
  visibleSec: number;
  widthPx: number;
  tolerancePx?: number;
}): 'start' | 'end' | null {
  if (!params.selectedRangeSec || params.visibleSec <= 0 || params.widthPx <= 0) return null;
  const tol = params.tolerancePx ?? 7;
  const startX = ((params.selectedRangeSec.startSec - params.viewStartSec) / params.visibleSec) * params.widthPx;
  const endX = ((params.selectedRangeSec.endSec - params.viewStartSec) / params.visibleSec) * params.widthPx;
  if (Math.abs(params.pointerX - startX) <= tol) return 'start';
  if (Math.abs(params.pointerX - endX) <= tol) return 'end';
  return null;
}

export function isTrackAudible(track: Track, allTracks: readonly Track[]): boolean {
  if (track.muted) return false;
  const anySolo = allTracks.some((t) => t.solo);
  return anySolo ? track.solo : true;
}

export function computeClipVisualGainMultiplier(params: {
  clip: TimelineClip;
  trackGainDb: number;
  relSecInClip: number;
  clipDurationSec: number;
}): number {
  const { clip, trackGainDb, relSecInClip, clipDurationSec } = params;
  const totalDb = (clip.gainDb || 0) + (trackGainDb || 0);
  let lin = Math.pow(10, totalDb / 20);
  const fadeInSec = Math.max(0, (clip.fadeInMs || 0) / 1000);
  const fadeOutSec = Math.max(0, (clip.fadeOutMs || 0) / 1000);
  if (fadeInSec > 0 && relSecInClip < fadeInSec) {
    lin *= Math.max(0, relSecInClip / fadeInSec);
  }
  if (fadeOutSec > 0 && clipDurationSec - relSecInClip < fadeOutSec) {
    lin *= Math.max(0, (clipDurationSec - relSecInClip) / fadeOutSec);
  }
  return Math.max(0, Math.min(2.5, lin));
}

export function computeHannSpectralColumn(params: {
  pcm: Float32Array;
  centerSample: number;
  sampleRate: number;
  bands: number;
  windowSize?: number;
}): Float32Array {
  const { pcm, centerSample, bands, windowSize = 128 } = params;
  const out = new Float32Array(Math.max(1, bands));
  if (!pcm || pcm.length === 0) return out;
  const half = Math.floor(windowSize / 2);
  const start = Math.max(0, centerSample - half);
  for (let b = 0; b < out.length; b++) {
    const freqNorm = ((b + 1) / (out.length + 1)) * 0.5;
    let re = 0;
    let im = 0;
    for (let n = 0; n < windowSize; n++) {
      const idx = start + n;
      const sample = idx < pcm.length ? pcm[idx] : 0;
      const hann = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (windowSize - 1)));
      const angle = 2 * Math.PI * freqNorm * n;
      re += sample * hann * Math.cos(angle);
      im -= sample * hann * Math.sin(angle);
    }
    const mag = Math.sqrt(re * re + im * im) / (windowSize * 0.25);
    out[b] = Math.min(1, Math.sqrt(mag));
  }
  return out;
}

export function colorWithAlpha(cssColor: string, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha));
  if (cssColor.startsWith('#')) {
    const hex = cssColor.slice(1);
    const full =
      hex.length === 3
        ? hex
            .split('')
            .map((c) => c + c)
            .join('')
        : hex;
    if (full.length === 6) {
      const r = parseInt(full.slice(0, 2), 16);
      const g = parseInt(full.slice(2, 4), 16);
      const b = parseInt(full.slice(4, 6), 16);
      return `rgba(${r}, ${g}, ${b}, ${a})`;
    }
  }
  if (cssColor.startsWith('rgb(')) {
    return cssColor.replace('rgb(', 'rgba(').replace(')', `, ${a})`);
  }
  return cssColor;
}
