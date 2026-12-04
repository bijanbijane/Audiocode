/**
 * SHAHAB Core — Deterministic Overlapping Audio Chunk Planner & Transcript Merger
 */

export const DEFAULT_SHAHAB_CHUNK_SEC = 24;
export const DEFAULT_SHAHAB_OVERLAP_SEC = 2;

export interface PlannedAudioChunk {
  readonly index: number;
  readonly startSample: number;
  readonly endSample: number;
  readonly startSec: number;
  readonly endSec: number;
}

export interface ChunkWordBucket<T> {
  readonly chunkStartSec: number;
  readonly chunkEndSec: number;
  readonly words: readonly T[];
}

export function planAudioChunks(params: {
  readonly totalSamples: number;
  readonly sampleRate: number;
  readonly maxChunkSec?: number;
  readonly overlapSec?: number;
}): PlannedAudioChunk[] {
  const safeRate = Number.isFinite(params.sampleRate) && params.sampleRate > 0 ? params.sampleRate : 16000;
  const totalSamples = Math.max(0, Math.floor(params.totalSamples));
  if (totalSamples === 0) return [];

  const maxChunkSec = Math.max(4, params.maxChunkSec ?? DEFAULT_SHAHAB_CHUNK_SEC);
  const overlapSec = Math.max(0, Math.min(maxChunkSec * 0.4, params.overlapSec ?? DEFAULT_SHAHAB_OVERLAP_SEC));

  const maxChunkSamples = Math.round(maxChunkSec * safeRate);
  if (totalSamples <= maxChunkSamples + Math.round(safeRate)) {
    return [
      {
        index: 0,
        startSample: 0,
        endSample: totalSamples,
        startSec: 0,
        endSec: Number((totalSamples / safeRate).toFixed(4)),
      },
    ];
  }

  const overlapSamples = Math.round(overlapSec * safeRate);
  const stepSamples = Math.max(Math.round(safeRate), maxChunkSamples - overlapSamples);

  const chunks: PlannedAudioChunk[] = [];
  let cursor = 0;
  let index = 0;

  while (cursor < totalSamples) {
    const endSample = Math.min(totalSamples, cursor + maxChunkSamples);
    chunks.push({
      index,
      startSample: cursor,
      endSample,
      startSec: Number((cursor / safeRate).toFixed(4)),
      endSec: Number((endSample / safeRate).toFixed(4)),
    });
    if (endSample >= totalSamples) break;
    cursor += stepSamples;
    index += 1;
  }

  return chunks;
}

export interface VadAwareChunkPlan {
  readonly skippedAllSilence: boolean;
  readonly chunks: PlannedAudioChunk[];
}

export function planVadAwareAudioChunks(params: {
  readonly pcm16k: Float32Array;
  readonly sampleRate: number;
  readonly maxChunkSec?: number;
  readonly overlapSec?: number;
  readonly silenceRmsThreshold?: number;
}): VadAwareChunkPlan {
  const safeRate = Number.isFinite(params.sampleRate) && params.sampleRate > 0 ? params.sampleRate : 16000;
  const totalSamples = params.pcm16k.length;
  if (totalSamples === 0) {
    return { skippedAllSilence: true, chunks: [] };
  }

  const threshold = params.silenceRmsThreshold ?? 0.0012;
  let peakAbs = 0;
  let sumSq = 0;
  for (let i = 0; i < totalSamples; i++) {
    const s = params.pcm16k[i];
    const abs = Math.abs(s);
    if (abs > peakAbs) peakAbs = abs;
    sumSq += s * s;
  }
  const overallRms = Math.sqrt(sumSq / totalSamples);
  if (peakAbs < 0.002 && overallRms < threshold) {
    return { skippedAllSilence: true, chunks: [] };
  }

  const maxChunkSec = Math.max(4, params.maxChunkSec ?? DEFAULT_SHAHAB_CHUNK_SEC);
  const overlapSec = Math.max(0, Math.min(maxChunkSec * 0.4, params.overlapSec ?? DEFAULT_SHAHAB_OVERLAP_SEC));
  const maxChunkSamples = Math.round(maxChunkSec * safeRate);
  if (totalSamples <= maxChunkSamples + Math.round(safeRate)) {
    return {
      skippedAllSilence: false,
      chunks: planAudioChunks({
        totalSamples,
        sampleRate: safeRate,
        maxChunkSec,
        overlapSec,
      }),
    };
  }

  const overlapSamples = Math.round(overlapSec * safeRate);
  const minChunkSamples = Math.max(Math.round(4 * safeRate), Math.round(maxChunkSamples * 0.45));
  const frameSamples = Math.max(1, Math.round(safeRate * 0.04)); // 40ms analysis window
  const searchRadiusSamples = Math.round(safeRate * 2.5);

  const chunks: PlannedAudioChunk[] = [];
  let cursor = 0;
  let index = 0;

  while (cursor < totalSamples) {
    const remaining = totalSamples - cursor;
    if (remaining <= maxChunkSamples) {
      chunks.push({
        index,
        startSample: cursor,
        endSample: totalSamples,
        startSec: Number((cursor / safeRate).toFixed(4)),
        endSec: Number((totalSamples / safeRate).toFixed(4)),
      });
      break;
    }

    const nominalEnd = cursor + maxChunkSamples;
    const searchStart = Math.max(cursor + minChunkSamples, nominalEnd - searchRadiusSamples);
    const searchEnd = Math.min(totalSamples - frameSamples, nominalEnd);

    let bestSplit = nominalEnd;
    let lowestEnergy = Infinity;
    for (let pos = searchStart; pos <= searchEnd; pos += frameSamples) {
      let frameSum = 0;
      for (let k = 0; k < frameSamples; k++) {
        const v = params.pcm16k[pos + k];
        frameSum += v * v;
      }
      if (frameSum < lowestEnergy) {
        lowestEnergy = frameSum;
        bestSplit = pos + Math.floor(frameSamples / 2);
      }
    }

    const endSample = Math.min(totalSamples, Math.max(cursor + minChunkSamples, bestSplit));
    chunks.push({
      index,
      startSample: cursor,
      endSample,
      startSec: Number((cursor / safeRate).toFixed(4)),
      endSec: Number((endSample / safeRate).toFixed(4)),
    });
    if (endSample >= totalSamples) break;
    cursor = Math.max(cursor + Math.round(safeRate), endSample - overlapSamples);
    index += 1;
  }

  return { skippedAllSilence: false, chunks };
}

export interface MergeableWordToken {
  readonly startSec: number;
  readonly endSec: number;
  readonly rawText: string;
}

export function mergeChunkedTranscriptWords<T extends MergeableWordToken>(params: {
  readonly buckets: readonly ChunkWordBucket<T>[];
  readonly totalDurationSec?: number;
}): T[] {
  const { buckets, totalDurationSec } = params;
  if (!buckets || buckets.length === 0) return [];
  if (buckets.length === 1) {
    return [...buckets[0].words];
  }

  const ordered = [...buckets].sort((a, b) => a.chunkStartSec - b.chunkStartSec);
  const merged: T[] = [];

  for (let bIdx = 0; bIdx < ordered.length; bIdx++) {
    const prevBucket = bIdx > 0 ? ordered[bIdx - 1] : null;
    const currBucket = ordered[bIdx];
    const nextBucket = bIdx + 1 < ordered.length ? ordered[bIdx + 1] : null;

    // Split overlap zones cleanly at midpoints so duplicate words across boundaries are discarded once
    const leftCutoffSec = prevBucket
      ? (prevBucket.chunkEndSec + currBucket.chunkStartSec) / 2
      : -Infinity;
    const rightCutoffSec = nextBucket
      ? (currBucket.chunkEndSec + nextBucket.chunkStartSec) / 2
      : Infinity;

    for (const word of currBucket.words) {
      const midSec = (word.startSec + word.endSec) / 2;
      if (prevBucket && midSec < leftCutoffSec) continue;
      if (nextBucket && midSec >= rightCutoffSec) continue;

      const clampedStart =
        totalDurationSec !== undefined
          ? Math.max(0, Math.min(totalDurationSec, word.startSec))
          : Math.max(0, word.startSec);
      const clampedEnd =
        totalDurationSec !== undefined
          ? Math.max(clampedStart, Math.min(totalDurationSec, word.endSec))
          : Math.max(clampedStart, word.endSec);

      // Guard exact adjacent duplicate word overlap near seam
      const last = merged[merged.length - 1];
      if (
        last &&
        last.rawText === word.rawText &&
        Math.abs(last.startSec - clampedStart) < 0.35
      ) {
        continue;
      }

      merged.push({
        ...word,
        startSec: Number(clampedStart.toFixed(4)),
        endSec: Number(clampedEnd.toFixed(4)),
      });
    }
  }

  return merged;
}
