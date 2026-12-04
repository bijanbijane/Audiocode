/**
 * SHAHAB SHARED CORE — Energy & Zero-Crossing Acoustic Speech Segment Detector
 *
 * Deterministic 16 kHz mono VAD & pause-aware chunk planner.
 */

export interface CoreVadOptions {
  readonly maxChunkSec?: number;
  readonly silenceDbfsThreshold?: number;
  readonly minSpeechDurationMs?: number;
  readonly hangoverMs?: number;
}

export interface CoreSpeechSegment {
  readonly startSample: number;
  readonly endSample: number;
  readonly startSec: number;
  readonly endSec: number;
  readonly peakDbfs: number;
}

export interface CoreVadResult {
  readonly hasSpeech: boolean;
  readonly speechRatio: number;
  readonly segments: readonly CoreSpeechSegment[];
}

const SAMPLE_RATE = 16_000;
const FRAME_MS = 20;
const FRAME_SAMPLES = (SAMPLE_RATE * FRAME_MS) / 1000; // 320 samples

export function detectCoreAcousticSpeechSegments(
  pcm16k: Float32Array,
  opts: CoreVadOptions = {},
): CoreVadResult {
  const totalSamples = pcm16k.length;
  if (totalSamples === 0) {
    return { hasSpeech: false, speechRatio: 0, segments: [] };
  }

  const maxChunkSec = Math.max(4, Math.min(30, opts.maxChunkSec ?? 24));
  const maxChunkSamples = Math.round(maxChunkSec * SAMPLE_RATE);
  const thresholdDbfs = opts.silenceDbfsThreshold ?? -55;
  const rmsThreshold = Math.pow(10, thresholdDbfs / 20);
  const minSpeechMs = Math.max(40, opts.minSpeechDurationMs ?? 120);
  const hangoverMs = Math.max(100, opts.hangoverMs ?? 300);

  const numFrames = Math.ceil(totalSamples / FRAME_SAMPLES);
  const activeFrames = new Uint8Array(numFrames);
  const framePeaks = new Float32Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    const start = f * FRAME_SAMPLES;
    const end = Math.min(totalSamples, start + FRAME_SAMPLES);
    let sumSq = 0;
    let peak = 0;
    for (let i = start; i < end; i++) {
      const v = Math.abs(pcm16k[i]);
      if (v > peak) peak = v;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start));
    framePeaks[f] = peak;
    if (rms >= rmsThreshold) {
      activeFrames[f] = 1;
    }
  }

  const hangoverFrames = Math.ceil(hangoverMs / FRAME_MS);
  const smoothed = new Uint8Array(numFrames);
  let remainingHangover = 0;
  for (let f = 0; f < numFrames; f++) {
    if (activeFrames[f] === 1) {
      smoothed[f] = 1;
      remainingHangover = hangoverFrames;
    } else if (remainingHangover > 0) {
      smoothed[f] = 1;
      remainingHangover--;
    }
  }

  const minSpeechFrames = Math.max(1, Math.ceil(minSpeechMs / FRAME_MS));
  const rawSegments: Array<{ startFrame: number; endFrame: number }> = [];
  let segStart = -1;
  for (let f = 0; f < numFrames; f++) {
    if (smoothed[f] === 1 && segStart === -1) {
      segStart = f;
    } else if (smoothed[f] === 0 && segStart !== -1) {
      if (f - segStart >= minSpeechFrames) {
        rawSegments.push({ startFrame: segStart, endFrame: f });
      }
      segStart = -1;
    }
  }
  if (segStart !== -1 && numFrames - segStart >= minSpeechFrames) {
    rawSegments.push({ startFrame: segStart, endFrame: numFrames });
  }

  let speechFrameCount = 0;
  const boundedSegments: CoreSpeechSegment[] = [];

  for (const seg of rawSegments) {
    speechFrameCount += seg.endFrame - seg.startFrame;
    let curStartSample = Math.max(0, (seg.startFrame - 2) * FRAME_SAMPLES);
    const segEndSample = Math.min(totalSamples, seg.endFrame * FRAME_SAMPLES);

    while (curStartSample < segEndSample) {
      const sliceEnd = Math.min(segEndSample, curStartSample + maxChunkSamples);
      let peak = 0;
      for (let i = curStartSample; i < sliceEnd; i++) {
        const a = Math.abs(pcm16k[i]);
        if (a > peak) peak = a;
      }
      const peakDbfs = peak > 1e-9 ? 20 * Math.log10(peak) : -120;
      boundedSegments.push({
        startSample: curStartSample,
        endSample: sliceEnd,
        startSec: Number((curStartSample / SAMPLE_RATE).toFixed(4)),
        endSec: Number((sliceEnd / SAMPLE_RATE).toFixed(4)),
        peakDbfs: Number(peakDbfs.toFixed(2)),
      });
      if (sliceEnd >= segEndSample) break;
      curStartSample = Math.max(curStartSample + SAMPLE_RATE, sliceEnd - Math.round(0.4 * SAMPLE_RATE));
    }
  }

  const speechRatio = Number((speechFrameCount / Math.max(1, numFrames)).toFixed(4));
  return {
    hasSpeech: boundedSegments.length > 0,
    speechRatio,
    segments: boundedSegments,
  };
}
