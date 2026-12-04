/**
 * SHAHAB SHARED CORE — Energy & Zero-Crossing Acoustic Speech Segment Detector
 *
 * Deterministic 16 kHz mono VAD & pause-aware chunk planner.
 */

export interface CoreVadOptions {
  readonly maxChunkSec?: number;
  readonly silenceDbfsThreshold?: number;
  readonly minSpeechDurationMs?: number;
  readonly preRollMs?: number;
  readonly hangoverMs?: number;
  readonly overlapSec?: number;
  readonly frameMs?: number;
  readonly hopMs?: number;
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
export function detectCoreAcousticSpeechSegments(
  pcm16k: Float32Array,
  opts: CoreVadOptions = {},
): CoreVadResult {
  const totalSamples = pcm16k.length;
  if (totalSamples === 0) {
    return { hasSpeech: false, speechRatio: 0, segments: [] };
  }

  if (
    opts.frameMs !== undefined &&
    (!Number.isFinite(opts.frameMs) || opts.frameMs <= 0)
  ) throw new RangeError('Invalid frameMs');
  if (
    opts.hopMs !== undefined &&
    (!Number.isFinite(opts.hopMs) || opts.hopMs <= 0)
  ) throw new RangeError('Invalid hopMs');
  if (
    opts.maxChunkSec !== undefined &&
    (!Number.isFinite(opts.maxChunkSec) || opts.maxChunkSec <= 0)
  ) throw new RangeError('Invalid maxChunkSec');

  const frameMs = opts.frameMs ?? 20;
  const hopMs = opts.hopMs ?? frameMs;
  if (frameMs > 100 || hopMs > frameMs) throw new RangeError('Invalid frame/hop configuration');

  const frameSamples = Math.max(1, Math.round(SAMPLE_RATE * frameMs / 1000));
  const hopSamples = Math.max(1, Math.round(SAMPLE_RATE * hopMs / 1000));
  const numFrames = Math.ceil(totalSamples / hopSamples);

  const maxChunkSec = opts.maxChunkSec === undefined
    ? 24
    : Math.max(0.001, Math.min(30, opts.maxChunkSec));
  const maxChunkSamples = Math.round(maxChunkSec * SAMPLE_RATE);
  const overlapSec = opts.overlapSec === undefined ? 0.4 : opts.overlapSec;
  if (!Number.isFinite(overlapSec) || overlapSec < 0) {
    throw new RangeError('Invalid overlapSec');
  }
  const overlapSamples = Math.round(
    SAMPLE_RATE * Math.min(maxChunkSec * 0.25, overlapSec),
  );
  const chunkStepSamples = Math.max(1, maxChunkSamples - overlapSamples);
  const thresholdDbfs = opts.silenceDbfsThreshold ?? -55;
  const rmsThreshold = Math.pow(10, thresholdDbfs / 20);
  const minSpeechMs = opts.minSpeechDurationMs === undefined
    ? 120
    : opts.minSpeechDurationMs;
  if (!Number.isFinite(minSpeechMs) || minSpeechMs < 0) {
    throw new RangeError('Invalid minSpeechDurationMs');
  }
  const hangoverMs = opts.hangoverMs === undefined
    ? 300
    : opts.hangoverMs;
  if (!Number.isFinite(hangoverMs) || hangoverMs < 0) {
    throw new RangeError('Invalid hangoverMs');
  }
  const preRollMs = opts.preRollMs === undefined ? 120 : opts.preRollMs;
  if (!Number.isFinite(preRollMs) || preRollMs < 0) {
    throw new RangeError('Invalid preRollMs');
  }

  if (opts.silenceDbfsThreshold !== undefined &&
    (!Number.isFinite(opts.silenceDbfsThreshold) || opts.silenceDbfsThreshold > 0)) {
    throw new RangeError('Invalid silenceDbfsThreshold');
  }

  const activeFrames = new Uint8Array(numFrames);
  const framePeaks = new Float32Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    const start = f * hopSamples;
    const end = Math.min(totalSamples, start + frameSamples);
    let sumSq = 0;
    let peak = 0;
    for (let i = start; i < end; i++) {
      const v = Math.abs(pcm16k[i]);
      if (!Number.isFinite(v)) continue;
      if (v > peak) peak = v;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start));
    framePeaks[f] = peak;
    if (rms >= rmsThreshold) {
      activeFrames[f] = 1;
    }
  }

  const minSpeechFrames = Math.ceil(minSpeechMs / hopMs);
  const hangoverFrames = Math.ceil(hangoverMs / hopMs);
  const rawSegments: Array<{ startFrame: number; endFrame: number; activeFrameCount: number }> = [];
  let segStart = -1;
  let activeFrameCount = 0;
  let lastActiveFrame = -1;
  for (let f = 0; f < numFrames; f++) {
    if (activeFrames[f] !== 1) continue;
    if (segStart === -1 || f - lastActiveFrame - 1 > hangoverFrames) {
      if (segStart !== -1 && activeFrameCount >= Math.max(1, minSpeechFrames)) {
        rawSegments.push({
          startFrame: segStart,
          endFrame: lastActiveFrame + 1,
          activeFrameCount,
        });
      }
      segStart = f;
      activeFrameCount = 1;
    } else {
      activeFrameCount++;
    }
    lastActiveFrame = f;
  }
  if (segStart !== -1) {
    if (activeFrameCount >= Math.max(1, minSpeechFrames)) {
        rawSegments.push({
          startFrame: segStart,
          endFrame: lastActiveFrame + 1,
          activeFrameCount,
        });
    }
  }

  let speechFrameCount = 0;
  const boundedSegments: CoreSpeechSegment[] = [];

  for (const seg of rawSegments) {
    speechFrameCount += seg.activeFrameCount;
    const preRollSamples = Math.round(SAMPLE_RATE * preRollMs / 1000);
    const postRollSamples = Math.round(SAMPLE_RATE * hangoverMs / 1000);
    let curStartSample = Math.max(0, seg.startFrame * hopSamples - preRollSamples);
    const rawSegEndSample = seg.endFrame * hopSamples;
    const segEndSample = Math.min(totalSamples, rawSegEndSample + postRollSamples);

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
      curStartSample += chunkStepSamples;
    }
  }

  const speechRatio = Number((speechFrameCount / Math.max(1, numFrames)).toFixed(4));
  return {
    hasSpeech: boundedSegments.length > 0,
    speechRatio,
    segments: boundedSegments,
  };
}
