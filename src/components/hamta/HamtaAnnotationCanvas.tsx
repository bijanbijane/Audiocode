import React, { useEffect, useMemo, useRef, useState } from 'react';
import { computeLogMelSpectrogram80, resampleTo16kMono } from '../../hamta/HamtaCtcEvidenceProvider';
import type { BenchmarkWordAnnotation } from '../../hamta/HamtaBenchmarkSuite';
import type {
  HumanAnnotationOverlapPair,
  HumanAnnotationPauseGap,
} from '../../hamta/HamtaEvaluationHarness';

export interface HamtaAnnotationCanvasProps {
  readonly samples: Float32Array;
  readonly sampleRateHz: number;
  readonly durationSec: number;
  readonly words: readonly BenchmarkWordAnnotation[];
  readonly selectedWordIds: ReadonlySet<string>;
  readonly overlaps: readonly HumanAnnotationOverlapPair[];
  readonly pauseGaps: readonly HumanAnnotationPauseGap[];
  readonly playheadSec: number;
  readonly zoomFactor: number;
  readonly panStartSec: number;
  readonly showSpectrogram: boolean;
  readonly isEditable: boolean;
  readonly onSeek: (sec: number) => void;
  readonly onUpdateWordBoundary: (
    annotationId: string,
    nextStartSec: number,
    nextEndSec: number,
  ) => void;
}

interface DragState {
  annotationId: string;
  edge: 'START' | 'END';
  origStartSec: number;
  origEndSec: number;
}

function infernoLikeColor(norm: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, norm));
  const r = Math.round(255 * Math.min(1, Math.max(0, 1.6 * t - 0.15)));
  const g = Math.round(255 * Math.min(1, Math.max(0, 1.4 * Math.pow(t, 1.5) - 0.1)));
  const b = Math.round(255 * Math.min(1, Math.max(0, 0.25 + 0.75 * Math.sin(Math.PI * t))));
  return [r, g, b];
}

export const HamtaAnnotationCanvas: React.FC<HamtaAnnotationCanvasProps> = ({
  samples,
  sampleRateHz,
  durationSec,
  words,
  selectedWordIds,
  overlaps,
  pauseGaps,
  playheadSec,
  zoomFactor,
  panStartSec,
  showSpectrogram,
  isEditable,
  onSeek,
  onUpdateWordBoundary,
}) => {
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const specCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);

  const safeDuration = Math.max(0.05, durationSec);
  const visibleDuration = Math.max(0.05, safeDuration / Math.max(1, zoomFactor));
  const viewStartSec = Math.max(0, Math.min(safeDuration - visibleDuration, panStartSec));
  const viewEndSec = Math.min(safeDuration, viewStartSec + visibleDuration);

  const overlapWordIdxSet = useMemo(() => {
    const s = new Set<number>();
    for (const o of overlaps) {
      s.add(o.prevIndex);
      s.add(o.nextIndex);
    }
    return s;
  }, [overlaps]);

  // Precompute 80-bin Log-Mel spectrogram once per audio sample when spectrogram view is toggled on
  const spectrogramData = useMemo(() => {
    if (!showSpectrogram || samples.length === 0 || sampleRateHz <= 0) return null;
    try {
      const pcm16k =
        Math.round(sampleRateHz) === 16000 ? samples : resampleTo16kMono(samples, sampleRateHz);
      // Cap frame window cleanly for UI responsiveness on multi-minute files
      const maxUiSamples = 16000 * 120;
      const sliced = pcm16k.length > maxUiSamples ? pcm16k.subarray(0, maxUiSamples) : pcm16k;
      const mel = computeLogMelSpectrogram80(sliced);
      return {
        ...mel,
        analyzedDurationSec: sliced.length / 16000,
      };
    } catch {
      return null;
    }
  }, [showSpectrogram, samples, sampleRateHz]);

  // Render Waveform + Word Boundaries + Pause Gaps + Overlap Highlights + Playhead
  useEffect(() => {
    const canvas = waveCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    ctx.clearRect(0, 0, width, height);

    const style = getComputedStyle(canvas);
    const bg = style.getPropertyValue('--avp-bg').trim() || '#0f172a';
    const border = style.getPropertyValue('--avp-border').trim() || '#334155';
    const brand = style.getPropertyValue('--avp-brand').trim() || '#3b82f6';
    const warn = style.getPropertyValue('--avp-warning').trim() || '#d97706';
    const danger = style.getPropertyValue('--avp-danger').trim() || '#ef4444';
    const textCol = style.getPropertyValue('--avp-text').trim() || '#e2e8f0';
    const mutedCol = style.getPropertyValue('--avp-text-secondary').trim() || '#94a3b8';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    const secToX = (sec: number) => ((sec - viewStartSec) / Math.max(1e-4, visibleDuration)) * width;

    // 1. Millisecond/second time ruler
    ctx.strokeStyle = border;
    ctx.fillStyle = mutedCol;
    ctx.font = '10px monospace';
    const tickStep = visibleDuration <= 0.5 ? 0.05 : visibleDuration <= 2 ? 0.2 : visibleDuration <= 6 ? 0.5 : 1;
    const firstTick = Math.ceil(viewStartSec / tickStep) * tickStep;
    for (let t = firstTick; t <= viewEndSec; t += tickStep) {
      const x = secToX(t);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 12);
      ctx.stroke();
      ctx.fillText(`${t.toFixed(tickStep < 0.1 ? 2 : 1)}s`, x + 2, 10);
    }

    // 2. Pause / silence highlights
    for (const gap of pauseGaps) {
      if (gap.endSec < viewStartSec || gap.startSec > viewEndSec) continue;
      const gx0 = Math.max(0, secToX(gap.startSec));
      const gx1 = Math.min(width, secToX(gap.endSec));
      if (gx1 - gx0 >= 2) {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.10)';
        ctx.fillRect(gx0, 18, gx1 - gx0, height - 22);
        if (gx1 - gx0 > 34) {
          ctx.fillStyle = mutedCol;
          ctx.font = '10px monospace';
          ctx.fillText(`${Math.round(gap.durationMs)}ms`, gx0 + 3, height - 8);
        }
      }
    }

    // 3. Word interval regions & draggable edge handles
    for (let idx = 0; idx < words.length; idx++) {
      const w = words[idx];
      if (w.endSec < viewStartSec || w.startSec > viewEndSec) continue;
      const x0 = Math.max(0, secToX(w.startSec));
      const x1 = Math.min(width, Math.max(x0 + 2, secToX(w.endSec)));
      const isSelected = selectedWordIds.has(w.annotationId);
      const hasOverlap = overlapWordIdxSet.has(idx);

      ctx.fillStyle = hasOverlap
        ? 'rgba(239, 68, 68, 0.24)'
        : isSelected
          ? 'rgba(59, 130, 246, 0.28)'
          : idx % 2 === 0
            ? 'rgba(59, 130, 246, 0.13)'
            : 'rgba(217, 119, 6, 0.11)';
      ctx.fillRect(x0, 20, x1 - x0, height - 24);

      const strokeCol = hasOverlap ? danger : isSelected ? '#60a5fa' : idx % 2 === 0 ? brand : warn;
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = isSelected || hasOverlap ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(x0, 20);
      ctx.lineTo(x0, height - 4);
      ctx.moveTo(x1, 20);
      ctx.lineTo(x1, height - 4);
      ctx.stroke();

      // Boundary grab handles
      if (isEditable) {
        ctx.fillStyle = strokeCol;
        ctx.fillRect(x0 - 2, 20, 4, 10);
        ctx.fillRect(x1 - 2, height - 14, 4, 10);
      }

      if (x1 - x0 >= 18) {
        ctx.fillStyle = textCol;
        ctx.font = '11px sans-serif';
        ctx.fillText(w.word, x0 + 4, 32, Math.max(14, x1 - x0 - 6));
      }
    }

    // 4. Center axis
    const midY = height * 0.58;
    const ampScale = height * 0.34;
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(width, midY);
    ctx.stroke();

    // 5. Zoomed waveform envelope
    const startIdx = Math.max(0, Math.floor(viewStartSec * sampleRateHz));
    const endIdx = Math.min(samples.length, Math.ceil(viewEndSec * sampleRateHz));
    const visibleSampleCount = Math.max(1, endIdx - startIdx);
    const step = Math.max(1, Math.floor(visibleSampleCount / width));

    ctx.strokeStyle = brand;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    for (let x = 0; x < width; x++) {
      const s0 = startIdx + Math.floor((x / width) * visibleSampleCount);
      const s1 = Math.min(endIdx, s0 + step);
      let minVal = 0;
      let maxVal = 0;
      for (let i = s0; i < s1; i++) {
        const v = samples[i];
        if (v < minVal) minVal = v;
        if (v > maxVal) maxVal = v;
      }
      ctx.moveTo(x, midY - maxVal * ampScale);
      ctx.lineTo(x, midY - minVal * ampScale);
    }
    ctx.stroke();

    // 6. Live playhead cursor
    if (playheadSec >= viewStartSec && playheadSec <= viewEndSec) {
      const px = secToX(playheadSec);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 1.75;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
      ctx.stroke();
    }
  }, [
    samples,
    sampleRateHz,
    words,
    selectedWordIds,
    overlapWordIdxSet,
    pauseGaps,
    playheadSec,
    viewStartSec,
    viewEndSec,
    visibleDuration,
    isEditable,
  ]);

  // Render Log-Mel Spectrogram
  useEffect(() => {
    const canvas = specCanvasRef.current;
    if (!canvas || !spectrogramData || !showSpectrogram) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    const img = ctx.createImageData(width, height);
    const { features, numFrames, numMelBins, analyzedDurationSec } = spectrogramData;

    const fStart = Math.max(0, Math.floor((viewStartSec / Math.max(0.01, analyzedDurationSec)) * numFrames));
    const fEnd = Math.min(
      numFrames,
      Math.ceil((viewEndSec / Math.max(0.01, analyzedDurationSec)) * numFrames),
    );
    const spanFrames = Math.max(1, fEnd - fStart);

    for (let x = 0; x < width; x++) {
      const f = Math.min(numFrames - 1, fStart + Math.floor((x / width) * spanFrames));
      const frameBase = f * numMelBins;
      for (let y = 0; y < height; y++) {
        const melBin = Math.min(numMelBins - 1, Math.floor(((height - 1 - y) / height) * numMelBins));
        const val = features[frameBase + melBin];
        // Features are CMVN-normalized roughly around [-2.5, +2.5]
        const norm = (val + 2.2) / 4.4;
        const [r, g, b] = infernoLikeColor(norm);
        const p = (y * width + x) * 4;
        img.data[p] = r;
        img.data[p + 1] = g;
        img.data[p + 2] = b;
        img.data[p + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // Draw word boundary vertical lines & playhead onto spectrogram
    const secToX = (sec: number) => ((sec - viewStartSec) / Math.max(1e-4, visibleDuration)) * width;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 1;
    for (const w of words) {
      if (w.endSec < viewStartSec || w.startSec > viewEndSec) continue;
      const x0 = secToX(w.startSec);
      const x1 = secToX(w.endSec);
      ctx.beginPath();
      ctx.moveTo(x0, 0);
      ctx.lineTo(x0, height);
      ctx.moveTo(x1, 0);
      ctx.lineTo(x1, height);
      ctx.stroke();
    }
    if (playheadSec >= viewStartSec && playheadSec <= viewEndSec) {
      const px = secToX(playheadSec);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
      ctx.stroke();
    }
  }, [spectrogramData, showSpectrogram, words, playheadSec, viewStartSec, viewEndSec, visibleDuration]);

  const xToSec = (clientX: number, rect: DOMRect): number => {
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return Number((viewStartSec + ratio * visibleDuration).toFixed(3));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const clickSec = xToSec(e.clientX, rect);

    if (isEditable) {
      // Check if user grabbed near a word start or end boundary (within 10px)
      const secPerPx = visibleDuration / Math.max(1, rect.width);
      const hitWindowSec = secPerPx * 10;
      for (const w of words) {
        if (Math.abs(clickSec - w.startSec) <= hitWindowSec) {
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragState({
            annotationId: w.annotationId,
            edge: 'START',
            origStartSec: w.startSec,
            origEndSec: w.endSec,
          });
          return;
        }
        if (Math.abs(clickSec - w.endSec) <= hitWindowSec) {
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragState({
            annotationId: w.annotationId,
            edge: 'END',
            origStartSec: w.startSec,
            origEndSec: w.endSec,
          });
          return;
        }
      }
    }

    onSeek(clickSec);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragState) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const targetSec = xToSec(e.clientX, rect);
    if (dragState.edge === 'START') {
      const clampedStart = Math.max(0, Math.min(dragState.origEndSec - 0.005, targetSec));
      onUpdateWordBoundary(dragState.annotationId, clampedStart, dragState.origEndSec);
    } else {
      const clampedEnd = Math.min(safeDuration, Math.max(dragState.origStartSec + 0.005, targetSec));
      onUpdateWordBoundary(dragState.annotationId, dragState.origStartSec, clampedEnd);
    }
  };

  const handlePointerUp = () => {
    if (dragState) setDragState(null);
  };

  return (
    <div className="space-y-2" dir="ltr">
      <div className="border border-[var(--avp-border)] rounded-md overflow-hidden">
        <canvas
          ref={waveCanvasRef}
          data-testid="hamta-annotation-waveform-canvas"
          width={960}
          height={156}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className="w-full h-[156px] block cursor-crosshair touch-none"
        />
      </div>
      {showSpectrogram && (
        <div className="border border-[var(--avp-border)] rounded-md overflow-hidden">
          <canvas
            ref={specCanvasRef}
            data-testid="hamta-annotation-spectrogram-canvas"
            width={960}
            height={112}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              onSeek(xToSec(e.clientX, rect));
            }}
            className="w-full h-[112px] block cursor-crosshair"
          />
        </div>
      )}
    </div>
  );
};
