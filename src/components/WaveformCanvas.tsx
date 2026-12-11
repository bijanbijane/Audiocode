import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  BookmarkPlus,
  ChevronDown,
  ChevronUp,
  Lock,
  Minimize2,
  Scissors,
  SplitSquareVertical,
  Volume2,
  Waves,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  AudioAsset,
  FlickRange,
  PersianWordToken,
  RecommendationActionMode,
  SmartRecommendation,
  Track,
} from '../contracts/v1_2';
import { selectPeakLevel } from '../engine/peakPyramid';
import { isGenuineAcousticWordToken } from '../utils/exportProjection';
import { flicksToSeconds, formatTimecode, secondsToFlicks } from '../engine/timebase';
import type { WaveformSelectionState } from './AuditionTransportBar';
import { readCanvasThemePalette, type CanvasThemePalette } from '../utils/canvasThemePalette';
import {
  colorWithAlpha,
  computeClipVisualGainMultiplier,
  computeCursorAnchoredZoomViewStart,
  computeHannSpectralColumn,
  computeRulerTicks,
  computeWaveformViewport,
  followPlayheadViewportStart,
  formatRulerTimeLabel,
  hitTestSelectionTrimHandle,
  isTrackAudible,
} from '../utils/waveformCanvasLogic';
import { shouldUseCompactMobileWaveform } from '../studio/layoutUtils';
import { buildSoftDeleteWaveformOverlays } from '../engine/word-deletion/SoftDeleteWaveformOverlay';

export interface TimelineMarkerItem {
  id: string;
  label: string;
  startSec: number;
}

interface WaveformCanvasProps {
  tracks: Track[];
  assets: Record<string, AudioAsset>;
  pcmSources?: Record<string, Float32Array>;
  tokens?: readonly PersianWordToken[];
  /** ACTIVE soft-delete token ids — painted as muted overlays on the waveform. */
  deletedWordTokenIds?: readonly string[];
  /** Independent acoustic pauses from HAMTA VAD analysis (not punctuation gaps). */
  acousticPauseMarkers?: readonly {
    readonly id: string;
    readonly startSec: number;
    readonly endSec: number;
    readonly durationMs: number;
    readonly kind: string;
    readonly trackId: string;
  }[];
  recommendations: SmartRecommendation[];
  selectedRecId: string | null;
  playheadSec: number;
  totalDurationSec: number;
  zoom: number;
  locale?: 'fa' | 'en';
  persianDigits?: boolean;
  showGrid?: boolean;
  showRuler?: boolean;
  showMarkers?: boolean;
  showEditRegions?: boolean;
  markers?: TimelineMarkerItem[];
  onZoomChange: (nextZoom: number) => void;
  onSeekSec: (sec: number) => void;
  onToggleTrackMute: (trackId: string) => void;
  onToggleTrackSolo: (trackId: string) => void;
  onSelectRecommendation: (recId: string) => void;
  onAddMarkerAtPlayhead?: () => void;
  onSplitAtPlayhead?: () => void;
  onCutWaveformRange?: (
    range: FlickRange,
    targetTrackId: string,
    mode: RecommendationActionMode,
    scope?: 'track' | 'all',
  ) => boolean | void;
  detectedSyncOffsetMs?: number;
  detectedClockDriftPpm?: number;
  onAutoAlignSyncedTracks?: () => void;
  onNudgeSyncedTracksMs?: (deltaMs: number) => void;
  selection?: WaveformSelectionState | null;
  onSelectionChange?: (next: WaveformSelectionState | null) => void;
  onPlaySelectionRange?: (sel: WaveformSelectionState) => void;
  viewFocusRange?: { startSec: number; endSec: number; nonce: number } | null;
  trackHeightPx?: number;
  onTrackHeightChange?: (nextTrackHeightPx: number) => void;
}

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  tracks,
  assets,
  pcmSources,
  tokens = [],
  deletedWordTokenIds = [],
  acousticPauseMarkers = [],
  recommendations,
  selectedRecId,
  playheadSec,
  totalDurationSec,
  zoom,
  locale = 'fa',
  persianDigits = false,
  showGrid = true,
  showRuler = true,
  showMarkers = true,
  showEditRegions = true,
  markers = [],
  onZoomChange,
  onSeekSec,
  onToggleTrackMute,
  onToggleTrackSolo,
  onSelectRecommendation,
  onAddMarkerAtPlayhead,
  onSplitAtPlayhead,
  onCutWaveformRange,
  detectedSyncOffsetMs = 0,
  detectedClockDriftPpm = 0,
  onAutoAlignSyncedTracks,
  onNudgeSyncedTracksMs,
  selection: controlledSelection,
  onSelectionChange,
  viewFocusRange,
  trackHeightPx = 82,
  onTrackHeightChange,
}) => {
  const isFa = locale === 'fa';
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const staticSignatureRef = useRef<string>('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(820);
  const [viewMode, setViewMode] = useState<'waveform' | 'spectral'>('waveform');
  const [showSyncPopover, setShowSyncPopover] = useState(false);
  const [showSecondaryTools, setShowSecondaryTools] = useState(false);
  const [internalSelection, setInternalSelection] = useState<WaveformSelectionState | null>(null);
  const [selectionScope, setSelectionScope] = useState<'track' | 'all'>('all');
  const [manualViewStartSec, setManualViewStartSec] = useState(0);
  const [hoverCursor, setHoverCursor] = useState<'ew-resize' | 'crosshair'>('crosshair');
  const [mobileWaveformExpanded, setMobileWaveformExpanded] = useState(false);
  const [themeRevision, setThemeRevision] = useState(0);
  const paletteRef = useRef<CanvasThemePalette>(readCanvasThemePalette());
  const prevPlayheadRef = useRef<number>(playheadSec);
  const suppressAutoFollowRef = useRef<boolean>(false);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const htmlEl = document.documentElement;
    const syncTheme = () => {
      paletteRef.current = readCanvasThemePalette();
      setThemeRevision((v) => v + 1);
    };
    syncTheme();
    const obs = new MutationObserver(syncTheme);
    obs.observe(htmlEl, { attributes: true, attributeFilter: ['class', 'data-theme'] });
    return () => obs.disconnect();
  }, []);

  const selectedRangeSec =
    controlledSelection !== undefined ? controlledSelection : internalSelection;
  const effectiveSelectionScope = selectedRangeSec?.scope ?? selectionScope;

  const setSelectedRangeSec = (next: WaveformSelectionState | null) => {
    if (onSelectionChange) onSelectionChange(next);
    if (controlledSelection === undefined) setInternalSelection(next);
  };

  type DragMode =
    | {
        kind: 'new';
        sec: number;
        startClientX: number;
        movedEnough: boolean;
        trackId: string;
        scope: 'track' | 'all';
      }
    | {
        kind: 'resize-start';
        fixedEndSec: number;
        trackId: string;
        scope: 'track' | 'all';
      }
    | {
        kind: 'resize-end';
        fixedStartSec: number;
        trackId: string;
        scope: 'track' | 'all';
      };
  const dragModeRef = useRef<DragMode | null>(null);
  const overviewPanRef = useRef<{ active: boolean; pointerId: number | null }>({
    active: false,
    pointerId: null,
  });

  useEffect(() => {
    const clearStuckDrag = () => {
      dragModeRef.current = null;
      overviewPanRef.current = { active: false, pointerId: null };
    };
    window.addEventListener('pointerup', clearStuckDrag);
    window.addEventListener('pointercancel', clearStuckDrag);
    window.addEventListener('blur', clearStuckDrag);
    return () => {
      window.removeEventListener('pointerup', clearStuckDrag);
      window.removeEventListener('pointercancel', clearStuckDrag);
      window.removeEventListener('blur', clearStuckDrag);
    };
  }, []);

  const totalClipsCount = tracks.reduce((acc, t) => acc + t.clips.length, 0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let rafId = 0;
    const applyWidth = () => {
      const next = Math.max(280, el.clientWidth);
      setContainerWidth((prev) => (prev === next ? prev : next));
    };
    applyWidth();
    const ro = new ResizeObserver(() => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(applyWidth);
    });
    ro.observe(el);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  const viewport = computeWaveformViewport({
    totalDurationSec,
    zoom,
    manualViewStartSec,
  });

  // Clamp manualViewStartSec when zoom returns to 1 or total duration shrinks
  useEffect(() => {
    if (zoom <= 1.001 && manualViewStartSec !== 0) {
      setManualViewStartSec(0);
    } else if (manualViewStartSec > viewport.maxViewStartSec + 0.001) {
      setManualViewStartSec(viewport.maxViewStartSec);
    }
  }, [zoom, manualViewStartSec, viewport.maxViewStartSec]);

  // Follow playhead gently only when playhead actually advances outside viewport (never on user seek inside viewport)
  useEffect(() => {
    const prev = prevPlayheadRef.current;
    prevPlayheadRef.current = playheadSec;
    if (suppressAutoFollowRef.current) {
      suppressAutoFollowRef.current = false;
      return;
    }
    if (zoom <= 1.001 || Math.abs(playheadSec - prev) < 0.0005) return;
    const nextStart = followPlayheadViewportStart({
      currentViewStartSec: viewport.viewStartSec,
      playheadSec,
      visibleSec: viewport.visibleSec,
      totalDurationSec: viewport.safeTotalSec,
    });
    if (Math.abs(nextStart - viewport.viewStartSec) > 0.01) {
      setManualViewStartSec(nextStart);
    }
  }, [playheadSec, zoom, viewport.viewStartSec, viewport.visibleSec, viewport.safeTotalSec]);

  useEffect(() => {
    if (!viewFocusRange) return;
    const len = Math.max(0.25, viewFocusRange.endSec - viewFocusRange.startSec);
    const nextZoom = Math.max(1, Math.min(12, Number((viewport.safeTotalSec / (len * 1.4)).toFixed(2))));
    const nextVisible = viewport.safeTotalSec / nextZoom;
    const maxStart = Math.max(0, viewport.safeTotalSec - nextVisible);
    const desiredStart = Math.max(0, Math.min(maxStart, viewFocusRange.startSec - len * 0.2));
    setManualViewStartSec(desiredStart);
    suppressAutoFollowRef.current = true;
    onSeekSec(viewFocusRange.startSec);
    onZoomChange(nextZoom);
  }, [viewFocusRange?.nonce]);

  const CANVAS_PAD_X = 6;
  const isCompactMobileWaveform = shouldUseCompactMobileWaveform(
    containerWidth,
    mobileWaveformExpanded,
  );
  const rulerHeight = showRuler ? (isCompactMobileWaveform ? 20 : 24) : 0;
  const markerLaneHeight =
    showMarkers && markers.length > 0 && !isCompactMobileWaveform ? 20 : 0;
  const tracksTopY = rulerHeight + markerLaneHeight;
  const trackHeight = isCompactMobileWaveform
    ? 22
    : Math.max(46, Math.min(180, Math.round(trackHeightPx)));

  // Layer 1 (Cached Offscreen Static Layer: Background, Ruler, Marker Lane, Grid, Clips, Waveforms/Spectral)
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = containerWidth;
    const height = tracksTopY + Math.max(1, tracks.length) * trackHeight;
    const targetW = Math.floor(width * dpr);
    const targetH = Math.floor(height * dpr);

    let offscreen = offscreenCanvasRef.current;
    if (!offscreen) {
      offscreen = document.createElement('canvas');
      offscreenCanvasRef.current = offscreen;
    }
    if (offscreen.width !== targetW || offscreen.height !== targetH) {
      offscreen.width = targetW;
      offscreen.height = targetH;
    }

    const ctx = offscreen.getContext('2d');
    if (!ctx) return;

    const palette = paletteRef.current;
    const { visibleSec, viewStartSec } = viewport;
    const plotWidth = Math.max(1, width - CANVAS_PAD_X * 2);
    const secToX = (sec: number) => CANVAS_PAD_X + ((sec - viewStartSec) / visibleSec) * plotWidth;

    ctx.save();
    ctx.scale(dpr, dpr);

    // Base surface (L2: Always Deep Navy #0D1520 / #090F17 for signal precision)
    ctx.fillStyle = palette.waveBg;
    ctx.fillRect(0, 0, width, height);

    // 1. Time Ruler & Vertical Grid (0.5px pixel-snapped; labels drawn in Layer 2 with playhead collision avoidance)
    const ticks = showRuler || showGrid
      ? computeRulerTicks(viewStartSec, visibleSec, plotWidth, 64, persianDigits).map((t) => ({
          ...t,
          x: t.x + CANVAS_PAD_X,
        }))
      : [];
    if (showRuler) {
      ctx.fillStyle = palette.waveSurface;
      ctx.fillRect(0, 0, width, rulerHeight);
      const rulerBottomY = Math.floor(rulerHeight) - 0.5;
      ctx.strokeStyle = palette.waveBorder;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, rulerBottomY);
      ctx.lineTo(width, rulerBottomY);
      ctx.stroke();

      for (const tick of ticks) {
        const lineX = Math.floor(tick.x) + 0.5;
        ctx.strokeStyle = palette.waveBorder;
        ctx.beginPath();
        ctx.moveTo(lineX, rulerHeight - 5);
        ctx.lineTo(lineX, rulerHeight);
        ctx.stroke();
      }
    }

    if (markerLaneHeight > 0) {
      ctx.fillStyle = colorWithAlpha(palette.waveSurface, 0.84);
      ctx.fillRect(0, rulerHeight, width, markerLaneHeight);
      const laneBottomY = Math.floor(tracksTopY) - 0.5;
      ctx.strokeStyle = palette.waveBorder;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, laneBottomY);
      ctx.lineTo(width, laneBottomY);
      ctx.stroke();
    }

    if (showGrid) {
      ctx.strokeStyle = palette.waveGrid;
      ctx.lineWidth = 1;
      for (const tick of ticks) {
        const lineX = Math.floor(tick.x) + 0.5;
        ctx.beginPath();
        ctx.moveTo(lineX, rulerHeight);
        ctx.lineTo(lineX, height);
        ctx.stroke();
      }
    }

    // 2. Render Each Track & Clipped Audio Regions
    if (tracks.length === 0 || totalClipsCount === 0) {
      ctx.fillStyle = palette.waveTextMuted;
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        isFa ? 'فایل صوتی برای نمایش شکل‌موج بارگذاری نشده است' : 'No audio clips loaded on timeline',
        width / 2,
        tracksTopY + (height - tracksTopY) / 2 + 4,
      );
      ctx.textAlign = 'left';
    } else {
      tracks.forEach((track, tIdx) => {
        const top = tracksTopY + tIdx * trackHeight;
        const midY = top + trackHeight / 2;
        const trackAudible = isTrackAudible(track, tracks);

        ctx.fillStyle = tIdx % 2 === 0 ? palette.waveBg : palette.waveSurface;
        ctx.fillRect(0, top, width, trackHeight);

        const bottomLineY = Math.floor(top + trackHeight) - 0.5;
        ctx.strokeStyle = palette.waveBorder;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, bottomLineY);
        ctx.lineTo(width, bottomLineY);
        ctx.stroke();

        if (showGrid) {
          const midLineY = Math.floor(midY) + 0.5;
          ctx.strokeStyle = palette.waveGrid;
          ctx.beginPath();
          ctx.moveTo(0, midLineY);
          ctx.lineTo(width, midLineY);
          ctx.stroke();
        }

        for (const clip of track.clips) {
          const clipStartSec = flicksToSeconds(clip.timelineRange.startFlicks);
          const clipEndSec = flicksToSeconds(clip.timelineRange.endFlicks);
          const clipDurationSec = Math.max(0.001, clipEndSec - clipStartSec);
          if (clipEndSec < viewStartSec || clipStartSec > viewStartSec + visibleSec) continue;

          const x0 = Math.max(0, secToX(clipStartSec));
          const x1 = Math.min(width, secToX(clipEndSec));
          const clipW = Math.max(1, x1 - x0);

          ctx.save();
          ctx.beginPath();
          ctx.rect(x0, top, clipW, trackHeight);
          ctx.clip();

          if (clip.kind === 'room-tone-fill') {
            ctx.fillStyle = colorWithAlpha(palette.waveStroke, 0.16);
            ctx.fillRect(x0, top + 8, clipW, trackHeight - 16);
            ctx.strokeStyle = palette.waveStroke;
            ctx.strokeRect(
              Math.floor(x0) + 0.5,
              top + 8.5,
              Math.max(1, clipW - 1),
              trackHeight - 17,
            );
            ctx.fillStyle = palette.waveText;
            ctx.font = '11px sans-serif';
            if (clipW > 48) {
              ctx.fillText('Room Tone', x0 + 6, top + 22);
            }
            ctx.restore();
            continue;
          }

          if (clipStartSec > 0.02 && x0 > 1 && x0 < width - 1) {
            ctx.strokeStyle = trackAudible ? palette.waveStroke : colorWithAlpha(palette.textMuted, 0.5);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(Math.floor(x0) + 0.5, top + 6);
            ctx.lineTo(Math.floor(x0) + 0.5, top + trackHeight - 6);
            ctx.stroke();
          }

          const asset = assets[clip.assetId];
          if (!asset) {
            ctx.restore();
            continue;
          }
          const sr = asset.nativeSampleRate;
          const visibleSamples = visibleSec * sr;
          const samplesPerPixel = visibleSamples / Math.max(1, plotWidth);
          const level = selectPeakLevel(asset.peakPyramid, samplesPerPixel);
          if (!level) {
            ctx.restore();
            continue;
          }

          const sourceStartSec = flicksToSeconds(clip.sourceStartFlicks);
          const pcm = pcmSources?.[clip.assetId];
          const baseStroke = tIdx === 0 ? palette.waveStroke : palette.waveStrokeSecondary;
          const dimmedStroke = colorWithAlpha(palette.textMuted, clip.muted ? 0.32 : 0.42);
          const barColor = !trackAudible || clip.muted ? dimmedStroke : baseStroke;
          const rmsColor =
            !trackAudible || clip.muted
              ? colorWithAlpha(palette.textMuted, 0.2)
              : colorWithAlpha(baseStroke, 0.4);

          const amp = (trackHeight - 18) * 0.5;
          const pxStart = Math.floor(x0);
          const pxEnd = Math.ceil(x1);

          if (viewMode === 'spectral' && pcm) {
            const bands = 10;
            const bandH = (trackHeight - 12) / bands;
            const colStep = 3;
            const alphaMul = trackAudible && !clip.muted ? 1 : 0.38;
            for (let px = pxStart; px < pxEnd; px += colStep) {
              const pxSec = viewStartSec + ((px - CANVAS_PAD_X) / Math.max(1, plotWidth)) * visibleSec;
              const relSecInClip = pxSec - clipStartSec;
              const gainMul = computeClipVisualGainMultiplier({
                clip,
                trackGainDb: track.gainDb,
                relSecInClip,
                clipDurationSec,
              });
              const srcSec = sourceStartSec + relSecInClip;
              const centerSample = Math.floor(srcSec * sr);
              const mags = computeHannSpectralColumn({
                pcm,
                centerSample,
                sampleRate: sr,
                bands,
                windowSize: 128,
              });

              for (let b = 0; b < bands; b++) {
                const mag = Math.min(1, mags[b] * Math.min(1.4, gainMul));
                if (mag < 0.03) continue;
                const bandColor =
                  mag > 0.65
                    ? colorWithAlpha(palette.warning, (0.24 + mag * 0.72) * alphaMul)
                    : mag > 0.35
                      ? colorWithAlpha(palette.waveStroke, (0.2 + mag * 0.68) * alphaMul)
                      : colorWithAlpha(palette.waveStrokeSecondary, (0.1 + mag * 0.55) * alphaMul);
                ctx.fillStyle = bandColor;
                const bandY = top + trackHeight - 6 - (b + 1) * bandH;
                ctx.fillRect(px, bandY, colStep, Math.max(1, bandH - 0.5));
              }
            }
          } else {
            const secPerPx = visibleSec / Math.max(1, plotWidth);
            for (let px = pxStart; px < pxEnd; px++) {
              const pxSec0 = viewStartSec + ((px - CANVAS_PAD_X) / Math.max(1, plotWidth)) * visibleSec;
              const pxSec1 = pxSec0 + secPerPx;
              const relSecInClip = pxSec0 - clipStartSec;
              const gainMul = computeClipVisualGainMultiplier({
                clip,
                trackGainDb: track.gainDb,
                relSecInClip,
                clipDurationSec,
              });
              const srcSec0 = sourceStartSec + relSecInClip;
              const srcSec1 = sourceStartSec + (pxSec1 - clipStartSec);
              const binStart = Math.max(0, Math.floor((srcSec0 * sr) / level.samplesPerBin));
              const binEnd = Math.min(
                level.max.length - 1,
                Math.max(binStart, Math.floor((srcSec1 * sr) / level.samplesPerBin)),
              );
              if (binStart >= level.max.length || binEnd < 0) continue;

              let maxV = -Infinity;
              let minV = Infinity;
              let rmsV = 0;
              for (let b = binStart; b <= binEnd; b++) {
                if (level.max[b] > maxV) maxV = level.max[b];
                if (level.min[b] < minV) minV = level.min[b];
                if (level.rms[b] > rmsV) rmsV = level.rms[b];
              }
              if (!Number.isFinite(maxV) || !Number.isFinite(minV)) continue;

              const scaledMax = Math.min(1, maxV * gainMul);
              const scaledMin = Math.max(-1, minV * gainMul);
              const scaledRms = Math.min(1, rmsV * gainMul);

              const yTop = midY - scaledMax * amp;
              const yBot = midY - scaledMin * amp;
              ctx.fillStyle = barColor;
              ctx.fillRect(px, yTop, 1, Math.max(1, yBot - yTop));

              const rmsH = scaledRms * amp;
              ctx.fillStyle = rmsColor;
              ctx.fillRect(px, midY - rmsH, 1, Math.max(1, rmsH * 2));
            }

            if (viewMode === 'spectral' && !pcm && clipW > 76) {
              ctx.fillStyle = colorWithAlpha(palette.warning, 0.85);
              ctx.font = '11px sans-serif';
              ctx.fillText(isFa ? 'نمای موج (PCM در دسترس نیست)' : 'Wave fallback', x0 + 6, top + 15);
            }
          }

          // Fade-In / Fade-Out Envelope Overlay
          const fadeInSec = Math.max(0, (clip.fadeInMs || 0) / 1000);
          const fadeOutSec = Math.max(0, (clip.fadeOutMs || 0) / 1000);
          if (fadeInSec > 0.01) {
            const fxEnd = Math.min(x1, secToX(clipStartSec + fadeInSec));
            if (fxEnd > x0 + 2) {
              ctx.strokeStyle = colorWithAlpha(palette.waveSelection, 0.78);
              ctx.lineWidth = 1.25;
              ctx.beginPath();
              ctx.moveTo(x0, top + trackHeight - 8);
              ctx.lineTo(fxEnd, top + 8);
              ctx.stroke();
            }
          }
          if (fadeOutSec > 0.01) {
            const fxStart = Math.max(x0, secToX(clipEndSec - fadeOutSec));
            if (x1 > fxStart + 2) {
              ctx.strokeStyle = colorWithAlpha(palette.waveSelection, 0.78);
              ctx.lineWidth = 1.25;
              ctx.beginPath();
              ctx.moveTo(fxStart, top + 8);
              ctx.lineTo(x1, top + trackHeight - 8);
              ctx.stroke();
            }
          }

          // Muted clip visual badge & subtle clip name label
          if (clip.muted && clipW > 46) {
            ctx.fillStyle = colorWithAlpha(palette.danger, 0.22);
            ctx.fillRect(x0 + 4, top + 5, 42, 16);
            ctx.fillStyle = palette.danger;
            ctx.font = 'bold 11px ui-monospace, monospace';
            ctx.fillText('MUTE', x0 + 8, top + 17);
          } else if (clipW > 76 && !isCompactMobileWaveform && trackHeight >= 54 && asset?.name) {
            ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
            let clipTitle = asset.name;
            const maxClipLabelW = Math.min(148, clipW - 18);
            if (ctx.measureText(clipTitle).width > maxClipLabelW) {
              while (clipTitle.length > 3 && ctx.measureText(`${clipTitle}…`).width > maxClipLabelW) {
                clipTitle = clipTitle.slice(0, -1);
              }
              clipTitle = `${clipTitle}…`;
            }
            const tagW = Math.min(clipW - 10, ctx.measureText(clipTitle).width + 10);
            ctx.fillStyle = colorWithAlpha(palette.waveSurface, 0.82);
            ctx.fillRect(x0 + 5, top + 4, tagW, 15);
            ctx.fillStyle = colorWithAlpha(palette.waveText, 0.82);
            ctx.fillText(clipTitle, x0 + 10, top + 15, Math.max(20, tagW - 8));
          }

          ctx.restore();
        }
      });
    }

    ctx.restore();
    staticSignatureRef.current = `${width}x${height}x${dpr}@${viewStartSec.toFixed(4)}/${visibleSec.toFixed(4)}/${themeRevision}`;
  }, [
    tracks,
    assets,
    pcmSources,
    totalClipsCount,
    viewport.viewStartSec,
    viewport.visibleSec,
    containerWidth,
    viewMode,
    showGrid,
    showRuler,
    rulerHeight,
    markerLaneHeight,
    tracksTopY,
    trackHeight,
    isCompactMobileWaveform,
    themeRevision,
    isFa,
    persianDigits,
  ]);

  // Layer 2 (Lightweight Interactive Overlay: Blits cached offscreen waveform, draws suggestions, selection, markers & playhead)
  useEffect(() => {
    const canvas = canvasRef.current;
    const offscreen = offscreenCanvasRef.current;
    if (!canvas || !offscreen) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = containerWidth;
    const height = tracksTopY + Math.max(1, tracks.length) * trackHeight;
    const targetW = Math.floor(width * dpr);
    const targetH = Math.floor(height * dpr);

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.drawImage(offscreen, 0, 0);
    ctx.scale(dpr, dpr);

    const palette = paletteRef.current;
    const { visibleSec, viewStartSec } = viewport;
    const plotWidth = Math.max(1, width - CANVAS_PAD_X * 2);
    const secToX = (sec: number) => CANVAS_PAD_X + ((sec - viewStartSec) / visibleSec) * plotWidth;

    const softDeleteOverlays = buildSoftDeleteWaveformOverlays({
      tokens,
      deletedWordTokenIds,
    });
    const softDeleteTokenIdSet = new Set(deletedWordTokenIds);
    const softDeleteOverlaysByTrack = new Map<
      string,
      Array<(typeof softDeleteOverlays)[number]>
    >();
    for (const overlay of softDeleteOverlays) {
      const existing = softDeleteOverlaysByTrack.get(overlay.trackId);
      if (existing) {
        existing.push(overlay);
      } else {
        softDeleteOverlaysByTrack.set(overlay.trackId, [overlay]);
      }
    }

    // 3. Pending Smart Suggestion Edit Regions & Active Selection Overlay
    tracks.forEach((track, tIdx) => {
      const top = tracksTopY + tIdx * trackHeight;

      if (showEditRegions) {
        for (const rec of recommendations) {
          if (rec.trackId !== track.id || rec.status !== 'Pending') continue;
          const rStart = flicksToSeconds(rec.range.startFlicks);
          const rEnd = flicksToSeconds(rec.range.endFlicks);
          const rx0 = secToX(rStart);
          const rx1 = secToX(rEnd);
          if (rx1 < 0 || rx0 > width) continue;

          const isSelected = rec.id === selectedRecId;
          const isWarning = rec.boundary.trailingEzafeRisk;
          const baseColor = isWarning ? palette.danger : palette.warning;
          ctx.fillStyle = colorWithAlpha(baseColor, isWarning ? 0.24 : isSelected ? 0.3 : 0.14);
          ctx.fillRect(rx0, top + 4, Math.max(2, rx1 - rx0), trackHeight - 8);

          ctx.strokeStyle = baseColor;
          ctx.lineWidth = isSelected ? 1.8 : 1;
          ctx.strokeRect(rx0, top + 4, Math.max(2, rx1 - rx0), trackHeight - 8);
        }
      }

      if (
        selectedRangeSec &&
        (selectedRangeSec.scope === 'all' || selectedRangeSec.trackId === track.id)
      ) {
        const sx0 = secToX(selectedRangeSec.startSec);
        const sx1 = secToX(selectedRangeSec.endSec);
        if (sx1 >= 0 && sx0 <= width) {
          ctx.fillStyle = colorWithAlpha(palette.waveSelection, 0.22);
          ctx.fillRect(sx0, top + 1, Math.max(2, sx1 - sx0), trackHeight - 2);
          ctx.strokeStyle = palette.waveSelection;
          ctx.lineWidth = 1.5;
          ctx.strokeRect(sx0, top + 1, Math.max(2, sx1 - sx0), trackHeight - 2);

          // Left & Right trim handles
          ctx.fillStyle = palette.waveSelection;
          ctx.fillRect(sx0 - 2, top + 2, 4, trackHeight - 4);
          ctx.fillRect(sx1 - 2, top + 2, 4, trackHeight - 4);
        }
      }

      // 3a. Soft-delete overlays (text Mark Deleted → muted band; audio EDL unchanged)
      if (showEditRegions && softDeleteOverlaysByTrack.has(track.id)) {
        const viewEndSec = viewStartSec + visibleSec;
        for (const overlay of softDeleteOverlaysByTrack.get(track.id)!) {
          if (overlay.endSec < viewStartSec || overlay.startSec > viewEndSec) continue;
          const ox0 = Math.max(CANVAS_PAD_X, secToX(overlay.startSec));
          const ox1 = Math.min(width - CANVAS_PAD_X, secToX(overlay.endSec));
          const ow = Math.max(2, ox1 - ox0);
          ctx.fillStyle = colorWithAlpha(palette.textMuted, 0.28);
          ctx.fillRect(ox0, top + 6, ow, trackHeight - 12);
          ctx.strokeStyle = colorWithAlpha(palette.textMuted, 0.7);
          ctx.setLineDash([4, 3]);
          ctx.lineWidth = 1;
          ctx.strokeRect(ox0 + 0.5, top + 6.5, ow - 1, trackHeight - 13);
          ctx.setLineDash([]);
          if (ow > 42) {
            ctx.fillStyle = colorWithAlpha(palette.waveText, 0.85);
            ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
            ctx.textAlign = 'left';
            ctx.fillText(isFa ? 'حذف متن' : 'Text Del', ox0 + 4, top + 18);
          }
        }
      }

      // 3a2. Independent acoustic pause overlays (VAD / HAMTA — not text spacing)
      if (!isCompactMobileWaveform && acousticPauseMarkers.length > 0) {
        const viewEndSec = viewStartSec + visibleSec;
        for (const pause of acousticPauseMarkers) {
          if (pause.trackId !== track.id) continue;
          if (pause.endSec < viewStartSec || pause.startSec > viewEndSec) continue;
          const px0 = Math.max(CANVAS_PAD_X, secToX(pause.startSec));
          const px1 = Math.min(width - CANVAS_PAD_X, secToX(pause.endSec));
          const pw = px1 - px0;
          if (pw < 1) continue;
          ctx.fillStyle = colorWithAlpha(palette.warning, pause.kind === 'EDGE_SILENCE' ? 0.08 : 0.14);
          ctx.fillRect(px0, top + 2, pw, Math.max(8, trackHeight - 4));
          ctx.strokeStyle = colorWithAlpha(palette.warning, 0.55);
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 2]);
          ctx.strokeRect(px0 + 0.5, top + 2.5, Math.max(1, pw - 1), Math.max(7, trackHeight - 5));
          ctx.setLineDash([]);
        }
      }

      // 3b. HAMTA Word / Segment Alignment Strip Overlay along bottom edge of track lane
      if (!isCompactMobileWaveform && trackHeight >= 54 && tokens.length > 0) {
        const stripH = 11;
        const stripY = top + trackHeight - stripH - 1;
        const viewEndSec = viewStartSec + visibleSec;
        const deletedTokenIdSet = softDeleteTokenIdSet;
        for (const tok of tokens) {
          if (tok.trackId !== track.id) continue;
          const wStartSec = flicksToSeconds(tok.range?.startFlicks ?? 0);
          const wEndSec = flicksToSeconds(tok.range?.endFlicks ?? 0);
          if (wEndSec < viewStartSec || wStartSec > viewEndSec) continue;

          const wx0 = Math.max(CANVAS_PAD_X, secToX(wStartSec));
          const wx1 = Math.min(width - CANVAS_PAD_X, secToX(Math.max(wStartSec, wEndSec)));
          const segW = wx1 - wx0;

          if (deletedTokenIdSet.has(tok.id)) {
            if (segW >= 1) {
              ctx.fillStyle = colorWithAlpha(palette.textMuted, 0.55);
              ctx.fillRect(wx0, stripY, segW, stripH);
              ctx.strokeStyle = colorWithAlpha(palette.textMuted, 0.9);
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(wx0 + 1, stripY + stripH / 2);
              ctx.lineTo(wx1 - 1, stripY + stripH / 2);
              ctx.stroke();
            }
            continue;
          }

          const isNeedsRealign = tok.alignmentProvenance === 'USER_EDITED_NEEDS_REALIGNMENT';
          const isError =
            tok.alignmentStatus === 'ALIGNMENT_FAILED' ||
            tok.alignmentStatus === 'TRANSCRIPT_MISMATCH_SUSPECTED' ||
            tok.alignmentStatus === 'OUT_OF_AUDIO_RANGE';

          if (isNeedsRealign) {
            ctx.fillStyle = colorWithAlpha(palette.warning, 0.85);
            ctx.fillRect(Math.max(CANVAS_PAD_X, wx0 - 1), stripY + 2, Math.max(3, segW), stripH - 3);
            continue;
          }

          if (isError || (tok.timingValid === false && wEndSec <= wStartSec)) {
            ctx.fillStyle = colorWithAlpha(palette.danger, 0.9);
            ctx.fillRect(Math.max(CANVAS_PAD_X, wx0 - 1), stripY, 2.5, stripH);
            continue;
          }

          if (segW < 1) continue;

          if (isGenuineAcousticWordToken(tok)) {
            const isUnderPlayhead = playheadSec >= wStartSec && playheadSec <= wEndSec;
            ctx.fillStyle = colorWithAlpha(
              palette.waveStroke,
              isUnderPlayhead ? 0.36 : 0.16,
            );
            ctx.fillRect(wx0, stripY, segW, stripH);
            ctx.strokeStyle = colorWithAlpha(
              palette.waveStroke,
              isUnderPlayhead ? 0.95 : 0.45,
            );
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(Math.floor(wx0) + 0.5, stripY + 1);
            ctx.lineTo(Math.floor(wx0) + 0.5, stripY + stripH - 1);
            ctx.stroke();

            if (segW >= 28 && tok.displayText) {
              ctx.save();
              ctx.beginPath();
              ctx.rect(wx0 + 2, stripY, segW - 4, stripH);
              ctx.clip();
              ctx.fillStyle = colorWithAlpha(palette.waveText, isUnderPlayhead ? 0.98 : 0.8);
              ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
              ctx.textAlign = 'center';
              ctx.fillText(tok.displayText, wx0 + segW / 2, stripY + stripH - 2);
              ctx.restore();
            }
          } else if (
            tok.alignmentSource === 'SegmentAnchored' ||
            tok.alignmentGranularity === 'SEGMENT_LEVEL'
          ) {
            ctx.save();
            ctx.strokeStyle = colorWithAlpha(palette.warning, 0.75);
            ctx.lineWidth = 1.5;
            ctx.setLineDash([3, 2]);
            ctx.beginPath();
            ctx.moveTo(wx0, stripY + stripH - 2);
            ctx.lineTo(wx1, stripY + stripH - 2);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = colorWithAlpha(palette.warning, 0.8);
            ctx.fillRect(Math.floor(wx0), stripY + stripH - 5, 1.5, 4);
            ctx.fillRect(Math.floor(wx1) - 1, stripY + stripH - 5, 1.5, 4);
            ctx.restore();
          } else {
            ctx.save();
            ctx.strokeStyle = colorWithAlpha(palette.warning, 0.45);
            ctx.lineWidth = 1;
            ctx.setLineDash([1.5, 2.5]);
            ctx.beginPath();
            ctx.moveTo(wx0, stripY + stripH - 2);
            ctx.lineTo(wx1, stripY + stripH - 2);
            ctx.stroke();
            ctx.restore();
          }
        }
      }
    });

    // 3c. Markers Overlay in Dedicated Marker Lane (collision-free from audio peaks)
    if (showMarkers && markers.length > 0) {
      let lastLabelEndX = -Infinity;
      const sortedMarkers = [...markers].sort((a, b) => a.startSec - b.startSec);
      ctx.font = '11px sans-serif';
      for (const m of sortedMarkers) {
        const mx = secToX(m.startSec);
        if (mx < 0 || mx > width) continue;
        const snappedX = Math.floor(mx) + 0.5;
        ctx.strokeStyle = colorWithAlpha(palette.waveStrokeSecondary, 0.72);
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(snappedX, tracksTopY);
        ctx.lineTo(snappedX, height);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = palette.waveStrokeSecondary;
        ctx.fillRect(mx - 3, Math.max(0, rulerHeight - 7), 6, 6);

        if (markerLaneHeight > 0 && m.label && mx >= lastLabelEndX + 4) {
          const maxAllowedChipW = Math.min(116, Math.max(44, width - Math.max(CANVAS_PAD_X, mx + 4) - 4));
          let displayLabel = m.label;
          ctx.save();
          ctx.direction = isFa ? 'rtl' : 'ltr';
          if (ctx.measureText(displayLabel).width > maxAllowedChipW - 10) {
            while (
              displayLabel.length > 1 &&
              ctx.measureText(`${displayLabel}…`).width > maxAllowedChipW - 10
            ) {
              displayLabel = displayLabel.slice(0, -1);
            }
            displayLabel = `${displayLabel}…`;
          }
          const textW = Math.min(maxAllowedChipW - 10, ctx.measureText(displayLabel).width);
          const chipW = textW + 10;
          const chipX = Math.max(CANVAS_PAD_X, Math.min(width - chipW - 2, mx + 4));
          const chipY = rulerHeight + 2;
          ctx.fillStyle = colorWithAlpha(palette.waveSurface, 0.94);
          ctx.fillRect(chipX, chipY, chipW, 16);
          ctx.strokeStyle = colorWithAlpha(palette.waveStrokeSecondary, 0.55);
          ctx.lineWidth = 1;
          ctx.strokeRect(Math.floor(chipX) + 0.5, chipY + 0.5, chipW, 16);
          ctx.fillStyle = palette.waveText;
          ctx.textAlign = isFa ? 'right' : 'left';
          ctx.fillText(
            displayLabel,
            isFa ? chipX + chipW - 5 : chipX + 5,
            chipY + 12,
            Math.max(24, chipW - 8),
          );
          ctx.restore();
          lastLabelEndX = chipX + chipW;
        }
      }
    }

    // 4. Crisp High-Contrast Playhead
    const playX = secToX(playheadSec);
    if (playX >= -1 && playX <= width + 1) {
      const clampedPlayX = Math.max(0.5, Math.min(width - 0.5, playX));
      ctx.strokeStyle = palette.wavePlayhead;
      ctx.lineWidth = 1.75;
      ctx.beginPath();
      ctx.moveTo(clampedPlayX, 0);
      ctx.lineTo(clampedPlayX, height);
      ctx.stroke();

      const triX = Math.max(5.5, Math.min(width - 5.5, clampedPlayX));
      ctx.fillStyle = palette.wavePlayhead;
      ctx.beginPath();
      ctx.moveTo(triX - 5.5, 0);
      ctx.lineTo(triX + 5.5, 0);
      ctx.lineTo(triX, 9);
      ctx.closePath();
      ctx.fill();
    }

    // 5. Ruler Tick Labels with Pill Backdrop & Playhead Triangle Clearance
    if (showRuler) {
      const rulerTicks = computeRulerTicks(
        viewStartSec,
        visibleSec,
        plotWidth,
        64,
        persianDigits,
      ).map((t) => ({ ...t, x: t.x + CANVAS_PAD_X }));
      ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'left';
      const playClearLeft = playX - 8;
      const playClearRight = playX + 12;
      let lastRulerLabelEndX = -Infinity;
      const textBaseY = isCompactMobileWaveform ? 14 : 16;

      for (const tick of rulerTicks) {
        let labelX = Math.max(CANVAS_PAD_X + 2, tick.x + 4);
        const labelW = ctx.measureText(tick.label).width;
        if (labelX < playClearRight && labelX + labelW > playClearLeft) {
          labelX = Math.max(labelX, playClearRight);
        }
        if (labelX > lastRulerLabelEndX + 8 && labelX + labelW <= width - 6) {
          ctx.fillStyle = colorWithAlpha(palette.waveSurface, 0.9);
          ctx.fillRect(labelX - 3, 2, labelW + 6, Math.max(13, rulerHeight - 4));
          ctx.fillStyle = palette.waveTextMuted;
          ctx.fillText(tick.label, labelX, textBaseY);
          lastRulerLabelEndX = labelX + labelW + 3;
        }
      }
    }

    ctx.restore();
  }, [
    tracks,
    assets,
    pcmSources,
    tokens,
    deletedWordTokenIds,
    acousticPauseMarkers,
    totalClipsCount,
    recommendations,
    selectedRecId,
    playheadSec,
    viewport.viewStartSec,
    viewport.visibleSec,
    containerWidth,
    selectedRangeSec,
    viewMode,
    showGrid,
    showRuler,
    showMarkers,
    showEditRegions,
    markers,
    rulerHeight,
    markerLaneHeight,
    tracksTopY,
    trackHeight,
    isCompactMobileWaveform,
    persianDigits,
    isFa,
    themeRevision,
  ]);

  const clientXToTimelineSec = (clientX: number): number => {
    const canvas = canvasRef.current;
    if (!canvas) return 0;
    const rect = canvas.getBoundingClientRect();
    const plotWidth = Math.max(1, rect.width - CANVAS_PAD_X * 2);
    const x = Math.max(0, Math.min(plotWidth, clientX - rect.left - CANVAS_PAD_X));
    return Math.max(
      0,
      Math.min(viewport.safeTotalSec, viewport.viewStartSec + (x / plotWidth) * viewport.visibleSec),
    );
  };

  const clientYToTrackId = (clientY: number): string => {
    const canvas = canvasRef.current;
    if (!canvas) return tracks[0]?.id ?? 'track-host';
    const rect = canvas.getBoundingClientRect();
    const y = clientY - rect.top - tracksTopY;
    const trackIdx = Math.max(0, Math.min(tracks.length - 1, Math.floor(y / trackHeight)));
    return tracks[trackIdx]?.id ?? tracks[0]?.id ?? 'track-host';
  };

  const seekFromCanvas = (sec: number) => {
    suppressAutoFollowRef.current = true;
    onSeekSec(sec);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const canvas = canvasRef.current;
    if (canvas && canvas.setPointerCapture) {
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer already inactive
      }
    }

    const rect = canvas?.getBoundingClientRect();
    const pointerX = rect ? e.clientX - rect.left - CANVAS_PAD_X : 0;
    const widthPx = rect ? Math.max(1, rect.width - CANVAS_PAD_X * 2) : Math.max(1, containerWidth - CANVAS_PAD_X * 2);
    const sec = clientXToTimelineSec(e.clientX);
    const trackId = clientYToTrackId(e.clientY);

    if (selectedRangeSec) {
      const hitHandle = hitTestSelectionTrimHandle({
        pointerX,
        selectedRangeSec,
        viewStartSec: viewport.viewStartSec,
        visibleSec: viewport.visibleSec,
        widthPx,
        tolerancePx: 7,
      });
      if (hitHandle === 'start') {
        dragModeRef.current = {
          kind: 'resize-start',
          fixedEndSec: selectedRangeSec.endSec,
          trackId: selectedRangeSec.trackId,
          scope: selectedRangeSec.scope,
        };
        return;
      }
      if (hitHandle === 'end') {
        dragModeRef.current = {
          kind: 'resize-end',
          fixedStartSec: selectedRangeSec.startSec,
          trackId: selectedRangeSec.trackId,
          scope: selectedRangeSec.scope,
        };
        return;
      }
    }

    dragModeRef.current = {
      kind: 'new',
      sec,
      startClientX: e.clientX,
      movedEnough: false,
      trackId,
      scope: effectiveSelectionScope,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const mode = dragModeRef.current;
    if (!mode) {
      if (selectedRangeSec && canvasRef.current) {
        const rect = canvasRef.current.getBoundingClientRect();
        const hitHandle = hitTestSelectionTrimHandle({
          pointerX: e.clientX - rect.left - CANVAS_PAD_X,
          selectedRangeSec,
          viewStartSec: viewport.viewStartSec,
          visibleSec: viewport.visibleSec,
          widthPx: Math.max(1, rect.width - CANVAS_PAD_X * 2),
          tolerancePx: 7,
        });
        const nextCursor = hitHandle ? 'ew-resize' : 'crosshair';
        if (nextCursor !== hoverCursor) setHoverCursor(nextCursor);
      } else if (hoverCursor !== 'crosshair') {
        setHoverCursor('crosshair');
      }
      return;
    }

    if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
      dragModeRef.current = null;
      return;
    }

    const curSec = clientXToTimelineSec(e.clientX);

    if (mode.kind === 'resize-start') {
      const startSec = Math.max(0, Math.min(mode.fixedEndSec - 0.04, curSec));
      setSelectedRangeSec({
        startSec,
        endSec: mode.fixedEndSec,
        trackId: mode.trackId,
        scope: mode.scope,
      });
      return;
    }

    if (mode.kind === 'resize-end') {
      const endSec = Math.min(viewport.safeTotalSec, Math.max(mode.fixedStartSec + 0.04, curSec));
      setSelectedRangeSec({
        startSec: mode.fixedStartSec,
        endSec,
        trackId: mode.trackId,
        scope: mode.scope,
      });
      return;
    }

    if (Math.abs(e.clientX - mode.startClientX) >= 4) {
      mode.movedEnough = true;
      setSelectedRangeSec({
        startSec: Math.min(mode.sec, curSec),
        endSec: Math.max(mode.sec, curSec),
        trackId: mode.trackId,
        scope: mode.scope,
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (canvas && canvas.hasPointerCapture?.(e.pointerId)) {
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    }

    const mode = dragModeRef.current;
    dragModeRef.current = null;
    const clickedSec = clientXToTimelineSec(e.clientX);

    if (mode && (mode.kind === 'resize-start' || mode.kind === 'resize-end')) return;

    if (mode && mode.kind === 'new' && mode.movedEnough) {
      const lo = Math.min(mode.sec, clickedSec);
      const hi = Math.max(mode.sec, clickedSec);
      if (hi - lo >= 0.02) {
        setSelectedRangeSec({
          startSec: lo,
          endSec: hi,
          trackId: mode.trackId,
          scope: mode.scope,
        });
        seekFromCanvas(lo);
        return;
      }
    }

    const clickedTrackId = clientYToTrackId(e.clientY);
    const clickedFlicks = secondsToFlicks(clickedSec);
    const hitRec = recommendations.find(
      (r) =>
        r.trackId === clickedTrackId &&
        r.status === 'Pending' &&
        clickedFlicks >= r.range.startFlicks &&
        clickedFlicks <= r.range.endFlicks,
    );
    if (hitRec) {
      onSelectRecommendation(hitRec.id);
    } else if (selectedRangeSec) {
      // Plain click outside selection handles clears stale selection cleanly
      setSelectedRangeSec(null);
    }

    seekFromCanvas(clickedSec);
  };

  const handlePointerCancel = () => {
    dragModeRef.current = null;
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const clickedSec = clientXToTimelineSec(e.clientX);
    const trackId = clientYToTrackId(e.clientY);
    const trk = tracks.find((t) => t.id === trackId);
    if (!trk) return;
    const clickedFlicks = secondsToFlicks(clickedSec);
    const hitClip = trk.clips.find(
      (c) => clickedFlicks >= c.timelineRange.startFlicks && clickedFlicks <= c.timelineRange.endFlicks,
    );
    if (hitClip) {
      const s = flicksToSeconds(hitClip.timelineRange.startFlicks);
      const en = flicksToSeconds(hitClip.timelineRange.endFlicks);
      setSelectedRangeSec({
        startSec: Number(s.toFixed(2)),
        endSec: Number(en.toFixed(2)),
        trackId: trk.id,
        scope: selectionScope,
      });
    }
  };

  const handleWheelZoom = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (e.ctrlKey || e.altKey || e.metaKey) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.25 : 0.8;
      const nextZoom = Math.max(1, Math.min(12, Number((zoom * factor).toFixed(2))));
      const rect = canvas?.getBoundingClientRect();
      const anchorRatio =
        rect && rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 0.5;
      const nextStart = computeCursorAnchoredZoomViewStart({
        oldViewStartSec: viewport.viewStartSec,
        oldZoom: zoom,
        nextZoom,
        anchorRatio,
        totalDurationSec: viewport.safeTotalSec,
      });
      setManualViewStartSec(nextStart);
      onZoomChange(nextZoom);
      return;
    }

    if (zoom > 1.001 && (Math.abs(e.deltaX) > 1 || e.shiftKey)) {
      e.preventDefault();
      const deltaPx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const deltaSec = (deltaPx / Math.max(200, containerWidth)) * viewport.visibleSec;
      const nextStart = Math.max(
        0,
        Math.min(viewport.maxViewStartSec, viewport.viewStartSec + deltaSec),
      );
      setManualViewStartSec(nextStart);
    }
  };

  const handleCanvasKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const step = e.shiftKey ? 0.5 : 0.25;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      // AC-04-001: single source of truth — block App global seek double-dispatch.
      e.preventDefault();
      e.stopPropagation();
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      const nextSec = Math.max(0, Math.min(viewport.safeTotalSec, playheadSec + dir * step));
      if (e.shiftKey) {
        const baseStart = selectedRangeSec ? selectedRangeSec.startSec : playheadSec;
        const lo = Math.min(baseStart, nextSec);
        const hi = Math.max(baseStart, nextSec);
        if (hi - lo >= 0.05) {
          setSelectedRangeSec({
            startSec: lo,
            endSec: hi,
            trackId: tracks[0]?.id ?? 'track-host',
            scope: effectiveSelectionScope,
          });
        }
      }
      onSeekSec(nextSec);
    } else if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      setManualViewStartSec(0);
      seekFromCanvas(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      setManualViewStartSec(viewport.maxViewStartSec);
      seekFromCanvas(viewport.safeTotalSec);
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      const nextZoom = Math.min(12, Number((zoom * 1.5).toFixed(2)));
      const anchorRatio =
        viewport.visibleSec > 0
          ? Math.max(0, Math.min(1, (playheadSec - viewport.viewStartSec) / viewport.visibleSec))
          : 0.5;
      setManualViewStartSec(
        computeCursorAnchoredZoomViewStart({
          oldViewStartSec: viewport.viewStartSec,
          oldZoom: zoom,
          nextZoom,
          anchorRatio,
          totalDurationSec: viewport.safeTotalSec,
        }),
      );
      onZoomChange(nextZoom);
    } else if (e.key === '-') {
      e.preventDefault();
      const nextZoom = Math.max(1, Number((zoom / 1.5).toFixed(2)));
      const anchorRatio =
        viewport.visibleSec > 0
          ? Math.max(0, Math.min(1, (playheadSec - viewport.viewStartSec) / viewport.visibleSec))
          : 0.5;
      setManualViewStartSec(
        computeCursorAnchoredZoomViewStart({
          oldViewStartSec: viewport.viewStartSec,
          oldZoom: zoom,
          nextZoom,
          anchorRatio,
          totalDurationSec: viewport.safeTotalSec,
        }),
      );
      onZoomChange(nextZoom);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedRangeSec && onCutWaveformRange) {
      e.preventDefault();
      handleExecuteWaveformRangeCut('sync-locked-ripple-cut');
    } else if (e.key === 'Escape' && selectedRangeSec) {
      e.preventDefault();
      setSelectedRangeSec(null);
    }
  };

  const handleSelectWindowAroundPlayhead = () => {
    const safeTotal = viewport.safeTotalSec;
    const center = Math.min(safeTotal - 0.25, Math.max(0.25, playheadSec || 1.2));
    const startSec = Math.max(0, center - 0.35);
    const endSec = Math.min(safeTotal, center + 0.35);
    setSelectedRangeSec({
      startSec: Number(startSec.toFixed(2)),
      endSec: Number(endSec.toFixed(2)),
      trackId: tracks[0]?.id ?? 'track-host',
      scope: selectionScope,
    });
  };

  const handleExecuteWaveformRangeCut = (mode: RecommendationActionMode) => {
    if (!selectedRangeSec || !onCutWaveformRange) return;
    const applied = onCutWaveformRange(
      {
        startFlicks: secondsToFlicks(selectedRangeSec.startSec),
        endFlicks: secondsToFlicks(selectedRangeSec.endSec),
      },
      selectedRangeSec.trackId,
      mode,
      selectedRangeSec.scope,
    );
    if (applied !== false) {
      setSelectedRangeSec(null);
    }
  };

  const hasSyncedPeerTrack = tracks.some((t, idx) => idx > 0 && Boolean(t.syncGroupId));
  const hasDetectedDrift =
    hasSyncedPeerTrack &&
    (Math.abs(detectedSyncOffsetMs) > 0.1 || Math.abs(detectedClockDriftPpm) > 1.0);

  return (
    <section
      data-testid="waveform-timeline-panel"
      aria-label={isFa ? 'خط زمان گفتار و شکل‌موج' : 'Speech timeline & waveform'}
      className="border-b border-[var(--avp-border)] bg-[var(--avp-surface)] shrink-0 overflow-hidden"
    >
      {/* UX-007: alignment strip legend */}
      <div
        data-testid="waveform-alignment-legend"
        className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 sm:px-3 py-1 border-b border-[var(--avp-border-subtle)] bg-[var(--avp-surface-secondary)]/40 text-[10px] text-[var(--avp-text-secondary)]"
        aria-label={isFa ? 'راهنمای رنگ هم‌ترازی' : 'Alignment color legend'}
      >
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-2 rounded-sm bg-[var(--avp-accent)]/40 border border-[var(--avp-accent)]/60" aria-hidden="true" />
          {isFa ? 'واژه آکوستیک' : 'Acoustic word'}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="w-3 h-0 border-t-2 border-dashed border-[var(--avp-warning)]"
            aria-hidden="true"
          />
          {isFa ? 'بخش / بدون CTC' : 'Segment / no CTC'}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-2 rounded-sm bg-[var(--avp-warning)]/80" aria-hidden="true" />
          {isFa ? 'نیازمند هم‌ترازی مجدد' : 'Needs realign'}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-sm bg-[var(--avp-danger)]" aria-hidden="true" />
          {isFa ? 'خطای هم‌ترازی' : 'Alignment error'}
        </span>
      </div>
      {/* Responsive Single-Line / Tablet-Safe Timeline Toolbar — 3 Segmented Studio Clusters */}
      <div className="min-h-[36px] flex flex-wrap 2xl:flex-nowrap items-center justify-between gap-1 sm:gap-1.5 px-2 sm:px-3 py-1 2xl:py-0 border-b border-[var(--avp-border)] bg-[var(--avp-surface)]">
        {/* Cluster 1 (Right/Start): Timeline Identity + Mobile Compact Toggle + Unified Sync & Drift Capsule */}
        <div className="flex items-center gap-1.5 sm:gap-2 text-xs min-w-0 shrink-0">
          <span className="font-bold text-[12px] sm:text-[12.5px] text-[var(--avp-text)] whitespace-nowrap">
            {isFa ? 'خط زمان گفتار' : 'Speech timeline'}
          </span>
          <span
            className="hidden sm:inline text-[10px] text-[var(--avp-text-muted)] whitespace-nowrap"
            data-testid="waveform-speech-timeline-hint"
          >
            {isFa ? 'هم‌تراز با رونویسی · نه DAW چندترکی کامل' : 'Transcript-synced · not a full DAW'}
          </span>
          <span data-testid="waveform-clips-count" className="sr-only">
            ({totalClipsCount} {isFa ? 'کلیپ داده' : 'data clips'})
          </span>

          <button
            type="button"
            data-testid="btn-toggle-mobile-waveform"
            aria-expanded={mobileWaveformExpanded}
            onClick={() => setMobileWaveformExpanded((v) => !v)}
            className="sm:hidden inline-flex items-center gap-1 min-h-[36px] px-2 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface-secondary)] text-[11px] font-medium text-[var(--avp-text-secondary)] cursor-pointer"
          >
            {mobileWaveformExpanded ? (
              <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span>{mobileWaveformExpanded ? (isFa ? 'فشرده' : 'Mini') : (isFa ? 'بزرگ' : 'Expand')}</span>
          </button>

          {hasSyncedPeerTrack ? (
            <button
              type="button"
              data-testid="btn-toggle-sync-drift"
              aria-expanded={showSyncPopover}
              onClick={() => setShowSyncPopover((v) => !v)}
              title={
                isFa
                  ? 'قفل همگام‌سازی فعال — بررسی و تنظیم انحراف زمانی ترک‌ها'
                  : 'Sync-Lock active — Inspect & align multi-track sync offset'
              }
              className={`inline-flex items-center gap-1 sm:gap-1.5 min-h-[44px] sm:min-h-[26px] px-2 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                showSyncPopover || hasDetectedDrift
                  ? 'border-[var(--avp-warning)]/40 bg-[var(--avp-warning-soft)]/70 text-[var(--avp-warning-text)]'
                  : 'border-[var(--avp-border)] bg-[var(--avp-surface-secondary)] text-[var(--avp-accent-text)]'
              }`}
            >
              <Lock className="w-3 h-3 text-[var(--avp-accent-text)] shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span className="hidden xl:inline text-[var(--avp-text-secondary)]">
                {isFa ? 'همگام' : 'Sync'}
              </span>
              <span className="hidden xl:inline text-[var(--avp-border-strong)]" aria-hidden="true">·</span>
              <bdi dir="ltr" className="avp-bidi-num font-mono font-semibold">
                {hasDetectedDrift
                  ? `Δ ${detectedSyncOffsetMs >= 0 ? '+' : ''}${detectedSyncOffsetMs.toFixed(1)}ms`
                  : '0.0ms'}
              </bdi>
            </button>
          ) : (
            <span
              className="inline-flex items-center gap-1 min-h-[26px] px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-surface-secondary)] text-[11px] text-[var(--avp-accent-text)] font-medium whitespace-nowrap"
              title={isFa ? 'قفل همگام‌سازی چندترکی فعال' : 'Multi-track Sync-Lock active'}
            >
              <Lock className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
              <span className="hidden xl:inline">{isFa ? 'همگام' : 'Sync'}</span>
            </span>
          )}
        </div>

        {/* Cluster 2 & 3 (Left/End): primary range + collapsible secondary (UX-012) */}
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-1 sm:gap-1.5 text-xs shrink-0">
          <button
            type="button"
            data-testid="btn-select-playhead-window"
            onClick={handleSelectWindowAroundPlayhead}
            aria-label={isFa ? 'انتخاب بازه اطراف مکان‌نما' : 'Select range around playhead'}
            title={isFa ? 'انتخاب بازه ۰.۷ ثانیه‌ای اطراف مکان‌نما' : 'Select 0.7s range around playhead'}
            className="inline-flex items-center justify-center gap-1 min-w-[44px] min-h-[44px] sm:min-w-[26px] sm:min-h-[26px] px-2 rounded-[5px] text-[11px] font-medium text-[var(--avp-text-secondary)] hover:text-[var(--avp-text)] hover:bg-[var(--avp-surface)] border border-[var(--avp-border)] cursor-pointer transition-colors"
          >
            <Scissors className="w-3.5 h-3.5 text-[var(--avp-warning)]" strokeWidth={1.75} aria-hidden="true" />
            <span className="hidden sm:inline">{isFa ? 'بازه' : 'Range'}</span>
          </button>

          <button
            type="button"
            data-testid="btn-toggle-waveform-secondary-tools"
            aria-expanded={showSecondaryTools}
            onClick={() => setShowSecondaryTools((v) => !v)}
            className="inline-flex items-center gap-1 min-h-[36px] sm:min-h-[26px] px-2 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface-secondary)] text-[11px] font-medium text-[var(--avp-text-secondary)] cursor-pointer"
          >
            {showSecondaryTools ? (
              <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span>{isFa ? 'ابزار بیشتر' : 'More tools'}</span>
          </button>

          {showSecondaryTools && (
          <div className="inline-flex items-center rounded-lg border border-[var(--avp-border)] bg-[var(--avp-surface-secondary)]/60 p-0.5">
            {onAddMarkerAtPlayhead && (
              <button
                type="button"
                data-testid="btn-add-timeline-marker"
                onClick={onAddMarkerAtPlayhead}
                aria-label={isFa ? 'ثبت نشانگر در مکان‌نما' : 'Add marker at playhead'}
                title={isFa ? 'ثبت نشانگر در مکان‌نما (M)' : 'Add marker at playhead (M)'}
                className="inline-flex items-center justify-center gap-1 min-w-[44px] min-h-[44px] sm:min-w-[26px] sm:min-h-[26px] px-2 rounded-[5px] text-[11px] font-medium text-[var(--avp-text-secondary)] hover:text-[var(--avp-text)] hover:bg-[var(--avp-surface)] cursor-pointer transition-colors"
              >
                <BookmarkPlus className="w-3.5 h-3.5 text-[var(--avp-accent)]" strokeWidth={1.75} aria-hidden="true" />
                <span className="hidden xl:inline">{isFa ? 'نشانگر' : 'Marker'}</span>
              </button>
            )}

            {onAddMarkerAtPlayhead && onSplitAtPlayhead && (
              <span className="w-px h-3 bg-[var(--avp-border)]" aria-hidden="true" />
            )}

            {onSplitAtPlayhead && (
              <button
                type="button"
                data-testid="btn-split-at-playhead"
                onClick={onSplitAtPlayhead}
                aria-label={isFa ? 'برش غیرمخرب در مکان‌نما' : 'Split at playhead'}
                title={isFa ? 'برش غیرمخرب در مکان‌نما' : 'Non-destructive split at playhead'}
                className="inline-flex items-center justify-center gap-1 min-w-[44px] min-h-[44px] sm:min-w-[26px] sm:min-h-[26px] px-2 rounded-[5px] text-[11px] font-medium text-[var(--avp-text-secondary)] hover:text-[var(--avp-text)] hover:bg-[var(--avp-surface)] cursor-pointer transition-colors"
              >
                <SplitSquareVertical className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span className="hidden xl:inline">{isFa ? 'برش' : 'Split'}</span>
              </button>
            )}
          </div>
          )}

          {showSecondaryTools && (
          <button
            type="button"
            data-testid="btn-toggle-selection-scope"
            onClick={() => {
              const nextScope = effectiveSelectionScope === 'all' ? 'track' : 'all';
              setSelectionScope(nextScope);
              if (selectedRangeSec) {
                setSelectedRangeSec({ ...selectedRangeSec, scope: nextScope });
              }
            }}
            className="inline-flex avp-btn avp-btn-sm avp-btn-ghost min-h-[26px] px-2"
          >
            {effectiveSelectionScope === 'all'
              ? isFa
                ? 'همه ترک‌ها'
                : 'All Tracks'
              : isFa
                ? 'ترک فعال'
                : 'Active Track'}
          </button>
          )}

          {/* Desktop Split Ratio Quick Presets [Mini | 30/70 | 50/50] — secondary chrome */}
          {showSecondaryTools && onTrackHeightChange && (
            <div
              role="group"
              aria-label={isFa ? 'نسبت ارتفاع تایم‌لاین و متن' : 'Timeline split ratio'}
              className="hidden lg:inline-flex items-center rounded-lg border border-[var(--avp-border)] bg-[var(--avp-surface-secondary)]/60 p-0.5"
            >
              {(
                [
                  { id: 'mini', px: 48, label: isFa ? 'مینی' : 'Mini' },
                  { id: 'balanced', px: 82, label: '30/70' },
                  { id: 'expanded', px: 132, label: '50/50' },
                ] as const
              ).map((preset) => {
                const isActive = Math.abs(trackHeight - preset.px) <= 10;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`btn-split-preset-${preset.id}`}
                    aria-pressed={isActive}
                    onClick={() => onTrackHeightChange(preset.px)}
                    title={
                      isFa
                        ? `تنظیم نسبت ارتفاع تایم‌لاین (${preset.label})`
                        : `Set timeline split ratio (${preset.label})`
                    }
                    className={`inline-flex items-center justify-center min-h-[26px] min-w-[28px] px-2 rounded-[5px] text-[11px] font-mono font-medium cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-[var(--avp-surface)] text-[var(--avp-accent-text)] font-semibold shadow-2xs'
                        : 'text-[var(--avp-text-secondary)] hover:text-[var(--avp-text)]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          )}

          {/* Cluster 3: View Mode & Zoom Capsule */}
          <div className="inline-flex items-center rounded-lg border border-[var(--avp-border)] bg-[var(--avp-surface-secondary)]/60 p-0.5">
            <button
              type="button"
              data-testid="btn-toggle-spectral-view"
              onClick={() => setViewMode((m) => (m === 'waveform' ? 'spectral' : 'waveform'))}
              className={`inline-flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[26px] px-2.5 sm:px-2 rounded-[5px] text-[11px] font-medium cursor-pointer transition-colors ${
                viewMode === 'spectral'
                  ? 'bg-[var(--avp-warning-soft)] text-[var(--avp-warning-text)] font-semibold'
                  : 'text-[var(--avp-text-secondary)] hover:text-[var(--avp-text)] hover:bg-[var(--avp-surface)]'
              }`}
            >
              {viewMode === 'spectral' ? (
                <Waves className="w-3.5 h-3.5 text-[var(--avp-warning)]" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Activity className="w-3.5 h-3.5 text-[var(--avp-accent)]" strokeWidth={1.75} aria-hidden="true" />
              )}
              <span>{viewMode === 'spectral' ? (isFa ? 'طیف' : 'Spectral') : isFa ? 'موج' : 'Wave'}</span>
            </button>

            <span className="w-px h-3 bg-[var(--avp-border)] mx-0.5" aria-hidden="true" />

            <div dir="ltr" className="inline-flex items-center">
              <button
                type="button"
                data-testid="btn-waveform-zoom-out"
                onClick={() => onZoomChange(Math.max(1, Number((zoom / 1.5).toFixed(2))))}
                aria-label={isFa ? 'کوچک‌نمایی' : 'Zoom out'}
                className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] sm:min-w-[26px] sm:min-h-[26px] rounded-[5px] text-[var(--avp-text-secondary)] hover:text-[var(--avp-text)] hover:bg-[var(--avp-surface)] cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                data-testid="btn-waveform-zoom-fit"
                onClick={() => onZoomChange(1)}
                title={isFa ? 'نمایش کامل (Fit)' : 'Fit to view'}
                className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[26px] px-1.5 rounded-[5px] font-mono tabular-nums text-[11px] font-semibold text-[var(--avp-text)] hover:bg-[var(--avp-surface)] cursor-pointer"
              >
                {zoom.toFixed(1)}x
              </button>
              <button
                type="button"
                data-testid="btn-waveform-zoom-in"
                onClick={() => onZoomChange(Math.min(12, Number((zoom * 1.5).toFixed(2))))}
                aria-label={isFa ? 'بزرگ‌نمایی' : 'Zoom in'}
                className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] sm:min-w-[26px] sm:min-h-[26px] rounded-[5px] text-[var(--avp-text-secondary)] hover:text-[var(--avp-text)] hover:bg-[var(--avp-surface)] cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
              {zoom > 1.05 && (
                <button
                  type="button"
                  onClick={() => onZoomChange(1)}
                  aria-label={isFa ? 'بازنشانی بزرگ‌نمایی' : 'Reset zoom'}
                  className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] sm:min-w-[26px] sm:min-h-[26px] rounded-[5px] text-[var(--avp-text-secondary)] hover:text-[var(--avp-text)] hover:bg-[var(--avp-surface)] cursor-pointer"
                >
                  <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Collapsible Multi-Track Sync Drift Drawer (opened via Δ badge in toolbar) */}
      {hasSyncedPeerTrack && showSyncPopover && (
        <div
          data-testid="waveform-sync-drift-bar"
          className="px-3 py-1.5 border-b border-[var(--avp-border)] bg-[var(--avp-surface-secondary)] flex flex-wrap items-center justify-between gap-2 text-[11px]"
        >
          <span
            data-testid="waveform-sync-drift-status"
            className={`font-medium flex items-center gap-1.5 ${
              hasDetectedDrift ? 'text-[var(--avp-warning-text)]' : 'text-[var(--avp-accent-text)]'
            }`}
          >
            {hasDetectedDrift ? (
              <>
                <span>{isFa ? 'انحراف همگام‌سازی:' : 'Sync Offset:'}</span>
                <bdi dir="ltr" className="avp-bidi-num">
                  {detectedSyncOffsetMs >= 0 ? '+' : ''}
                  {detectedSyncOffsetMs.toFixed(1)} ms
                </bdi>
              </>
            ) : (
              <span>
                {isFa
                  ? 'ترک‌های همگام هم‌تراز هستند (0.0 ms)'
                  : 'Synced Tracks Aligned (0.0 ms)'}
              </span>
            )}
          </span>
          <div className="flex items-center gap-1.5">
            {onNudgeSyncedTracksMs && (
              <>
                <button
                  type="button"
                  data-testid="btn-nudge-sync-minus"
                  onClick={() => onNudgeSyncedTracksMs(-5)}
                  className="avp-btn avp-btn-sm avp-btn-outline"
                >
                  <bdi dir="ltr" className="avp-bidi-num">-5ms</bdi>
                </button>
                <button
                  type="button"
                  data-testid="btn-nudge-sync-plus"
                  onClick={() => onNudgeSyncedTracksMs(5)}
                  className="avp-btn avp-btn-sm avp-btn-outline"
                >
                  <bdi dir="ltr" className="avp-bidi-num">+5ms</bdi>
                </button>
              </>
            )}
            {onAutoAlignSyncedTracks && hasDetectedDrift && (
              <button
                type="button"
                data-testid="btn-auto-align-sync"
                onClick={onAutoAlignSyncedTracks}
                className="avp-btn avp-btn-sm avp-btn-warning-tonal"
              >
                {isFa ? 'هم‌ترازسازی' : 'Auto Align'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowSyncPopover(false)}
              aria-label={isFa ? 'بستن تنظیم همگام‌سازی' : 'Close sync alignment'}
              className="avp-btn-icon avp-btn-icon-sm avp-touch-icon"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      )}

      {/* Mobile (<md) Compact Horizontal Track Strip (hidden in collapsed mobile mini-timeline to give transcript >=64% height) */}
      {!isCompactMobileWaveform && (
        <div className="flex md:hidden items-center justify-between gap-2 px-3 py-1 border-b border-[var(--avp-border)] bg-[var(--avp-surface-secondary)] overflow-x-auto">
          {tracks.map((track, idx) => {
            const isHost = idx === 0;
            return (
              <div key={track.id} className="inline-flex items-center gap-1.5 shrink-0 text-xs">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    isHost ? 'bg-emerald-500' : 'bg-sky-400'
                  }`}
                  aria-hidden="true"
                />
                <span className="font-semibold text-[var(--avp-text)]">
                  {track.speakerLabel || track.name}
                </span>
                <button
                  type="button"
                  onClick={() => onToggleTrackMute(track.id)}
                  aria-label={`${isFa ? 'قطع صدا' : 'Mute'} ${track.name}`}
                  aria-pressed={track.muted}
                  className={`inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-2.5 rounded-md border border-[var(--avp-border)] text-[11px] font-mono font-semibold cursor-pointer ${
                    track.muted
                      ? 'bg-[var(--avp-danger-soft)] text-[var(--avp-danger)]'
                      : 'bg-[var(--avp-surface)] text-[var(--avp-text-secondary)]'
                  }`}
                >
                  M
                </button>
                <button
                  type="button"
                  onClick={() => onToggleTrackSolo(track.id)}
                  aria-label={`${isFa ? 'تک‌صدایی' : 'Solo'} ${track.name}`}
                  aria-pressed={track.solo}
                  className={`inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-2.5 rounded-md border border-[var(--avp-border)] text-[11px] font-mono font-semibold cursor-pointer ${
                    track.solo
                      ? 'bg-[var(--avp-warning-soft)] text-[var(--avp-warning-text)]'
                      : 'bg-[var(--avp-surface)] text-[var(--avp-text-secondary)]'
                  }`}
                >
                  S
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Desktop Track Headers (--avp-track-header-w LEFT axis, aligned with canvas ruler & marker lane) */}
      <div dir="ltr" className="grid grid-cols-1 md:grid-cols-[var(--avp-track-header-w)_1fr]">
        <div className="hidden md:flex border-r border-[var(--avp-border)] bg-[var(--avp-surface-secondary)] flex-col">
          {showRuler && (
            <div className="h-[24px] px-2 flex items-center justify-between text-[11px] text-[var(--avp-accent-text)] border-b border-[var(--avp-border)] avp-bidi-num font-semibold">
              <span>{formatTimecode(secondsToFlicks(playheadSec))}</span>
              <span className="text-[11px] uppercase tracking-wider text-[var(--avp-text-muted)] font-sans">
                0s →
              </span>
            </div>
          )}
          {markerLaneHeight > 0 && (
            <div className="h-[20px] px-2 flex items-center text-[11px] text-[var(--avp-text-muted)] border-b border-[var(--avp-border)]">
              {isFa ? 'نشانگرها' : 'Markers'}
            </div>
          )}
          {tracks.map((track, idx) => {
            const isHost = idx === 0;
            const roleLabel = isHost ? (isFa ? 'میزبان' : 'Host') : isFa ? 'مهمان' : 'Guest';
            const isCompactTrack = trackHeight < 62;
            return (
              <div
                key={track.id}
                dir={isFa ? 'rtl' : 'ltr'}
                style={{
                  height: `${trackHeight}px`,
                  borderLeftColor: isHost ? 'var(--avp-track-host)' : 'var(--avp-track-guest)',
                }}
                className="px-2 pt-1.5 pb-2 border-b border-[var(--avp-border)] last:border-b-0 border-l-[3px] flex flex-col justify-between overflow-hidden"
              >
                {/* Row 1: Color Dot + Speaker Identity (Start) + Segmented [M|S] Studio Pill (End) */}
                <div className="flex items-center justify-between gap-1.5 min-w-0">
                  <div className="min-w-0 flex items-center gap-1.5">
                    <span
                      style={{
                        backgroundColor: isHost ? 'var(--avp-track-host)' : 'var(--avp-track-guest)',
                      }}
                      className="w-2 h-2 rounded-full shrink-0"
                      aria-hidden="true"
                    />
                    <span
                      className="text-xs font-bold text-[var(--avp-text)] truncate"
                      title={track.name}
                    >
                      {track.speakerLabel || track.name}
                    </span>
                  </div>

                  {/* Unified Segmented [M | S] Control Pill (>= 24px WCAG 2.5.8 target) */}
                  <div
                    className="inline-flex items-center rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] overflow-hidden shrink-0"
                    dir="ltr"
                  >
                    <button
                      type="button"
                      onClick={() => onToggleTrackMute(track.id)}
                      aria-label={`${isFa ? 'قطع صدا' : 'Mute'} ${track.name}`}
                      aria-pressed={track.muted}
                      className={`inline-flex items-center justify-center w-[26px] h-[24px] text-[11px] font-mono font-bold cursor-pointer transition-colors ${
                        track.muted
                          ? 'bg-[var(--avp-danger-soft)] text-[var(--avp-danger)]'
                          : 'text-[var(--avp-text-secondary)] hover:bg-[var(--avp-surface-hover)] hover:text-[var(--avp-text)]'
                      }`}
                    >
                      M
                    </button>
                    <span className="w-px h-3.5 bg-[var(--avp-border)]" aria-hidden="true" />
                    <button
                      type="button"
                      onClick={() => onToggleTrackSolo(track.id)}
                      aria-label={`${isFa ? 'تک‌صدایی' : 'Solo'} ${track.name}`}
                      aria-pressed={track.solo}
                      className={`inline-flex items-center justify-center w-[26px] h-[24px] text-[11px] font-mono font-bold cursor-pointer transition-colors ${
                        track.solo
                          ? 'bg-[var(--avp-warning-soft)] text-[var(--avp-warning-text)]'
                          : 'text-[var(--avp-text-secondary)] hover:bg-[var(--avp-surface-hover)] hover:text-[var(--avp-text)]'
                      }`}
                    >
                      S
                    </button>
                  </div>
                </div>

                {/* UX-007: role label only — remove decorative fake gain meter */}
                {!isCompactTrack && (
                  <div className="flex items-center justify-between gap-2 text-[11px] min-w-0">
                    <span className="text-[var(--avp-text-muted)] font-medium truncate min-w-0">
                      {roleLabel} · <bdi dir="ltr" className="font-mono text-[11px]">{`CH${idx + 1}`}</bdi>
                    </span>
                    {track.muted ? (
                      <span className="font-mono text-[11px] text-[var(--avp-danger)] font-semibold shrink-0">
                        MUTE
                      </span>
                    ) : null}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div
          ref={containerRef}
          data-testid={isCompactMobileWaveform ? 'mobile-compact-waveform-bar' : undefined}
          className="avp-waveform-stage w-full overflow-hidden select-none"
        >
          <canvas
            ref={canvasRef}
            tabIndex={0}
            role="slider"
            aria-valuemin={0}
            aria-valuemax={Number(viewport.safeTotalSec.toFixed(2))}
            aria-valuenow={Number(Math.max(0, Math.min(viewport.safeTotalSec, playheadSec)).toFixed(2))}
            aria-valuetext={
              isFa
                ? `${formatRulerTimeLabel(playheadSec, true)} از ${formatRulerTimeLabel(viewport.safeTotalSec, true)}`
                : `${formatRulerTimeLabel(playheadSec, true)} of ${formatRulerTimeLabel(viewport.safeTotalSec, true)}`
            }
            data-testid="waveform-canvas"
            aria-label={isFa ? 'بوم شکل‌موج صوتی تعاملی' : 'Interactive audio waveform canvas'}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onDoubleClick={handleDoubleClick}
            onWheel={handleWheelZoom}
            onKeyDown={handleCanvasKeyDown}
            className={`block w-full touch-none focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--avp-accent)] ${
              hoverCursor === 'ew-resize' ? 'cursor-ew-resize' : 'cursor-crosshair'
            }`}
          />
          {zoom > 1.05 && (
            <div
              role="scrollbar"
              aria-controls="waveform-canvas"
              aria-orientation="horizontal"
              aria-label={isFa ? 'جابجایی افقی در تایملاین بزرگ‌نمایی‌شده' : 'Zoomed timeline pan bar'}
              aria-valuemin={0}
              aria-valuemax={Number(viewport.maxViewStartSec.toFixed(2))}
              aria-valuenow={Number(viewport.viewStartSec.toFixed(2))}
              data-testid="waveform-overview-scrollbar"
              onPointerDown={(e) => {
                const el = e.currentTarget;
                el.setPointerCapture?.(e.pointerId);
                overviewPanRef.current = { active: true, pointerId: e.pointerId };
                const rect = el.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                const targetStart = Math.max(
                  0,
                  Math.min(viewport.maxViewStartSec, ratio * viewport.safeTotalSec - viewport.visibleSec * 0.5),
                );
                setManualViewStartSec(targetStart);
              }}
              onPointerMove={(e) => {
                if (!overviewPanRef.current.active) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                const targetStart = Math.max(
                  0,
                  Math.min(viewport.maxViewStartSec, ratio * viewport.safeTotalSec - viewport.visibleSec * 0.5),
                );
                setManualViewStartSec(targetStart);
              }}
              onPointerUp={(e) => {
                overviewPanRef.current = { active: false, pointerId: null };
                if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                  try {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  } catch {
                    // Ignore
                  }
                }
              }}
              className="relative h-3 w-full border-t border-[var(--avp-border)] bg-[var(--avp-surface-secondary)] cursor-grab active:cursor-grabbing touch-none"
            >
              <div
                style={{
                  left: `${(viewport.viewStartSec / viewport.safeTotalSec) * 100}%`,
                  width: `${Math.max(4, (viewport.visibleSec / viewport.safeTotalSec) * 100)}%`,
                }}
                className="absolute top-0.5 bottom-0.5 rounded-sm bg-[var(--avp-accent)]/55 hover:bg-[var(--avp-accent)]/80 transition-colors"
              />
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
