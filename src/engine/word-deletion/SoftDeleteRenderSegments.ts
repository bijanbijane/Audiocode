/**
 * Engine03 soft-delete render segments.
 *
 * Soft-delete (Mark Deleted) is silence-preserving: source duration == output duration.
 * Deleted word ranges are listed as silence segments; everything else is retained audio.
 * Ripple shortening is NOT produced here — that remains explicit audio Cut / EDL removal.
 */
import type { FlickRange } from '../../contracts/v1_2';
import { flicksToSamples } from '../timebase';
import type {
  WordDeletionTimelineSegment,
  WordDeletionVirtualProjection,
} from './WordDeletionTypes';

export interface SoftDeleteSilenceSourceRange {
  readonly trackId: string;
  readonly decisionId: string | null;
  readonly tokenIds: readonly string[];
  readonly sourceRange: FlickRange;
}

export interface SoftDeleteEngine03Segment {
  readonly segmentIndex: number;
  readonly trackId: string;
  readonly kind: 'retained' | 'silence';
  readonly sourceStartSample: number;
  readonly sourceEndSample: number;
  readonly outputStartSample: number;
  readonly outputEndSample: number;
  readonly sourceStartFlicks: number;
  readonly sourceEndFlicks: number;
  readonly outputStartFlicks: number;
  readonly outputEndFlicks: number;
  readonly deletedDecisionId: string | null;
  readonly originalTokenIds: readonly string[];
}

export interface SoftDeleteEngine03RenderPlan {
  readonly trackId: string;
  readonly sampleRate: number;
  readonly totalSourceSamples: number;
  readonly expectedOutputSamples: number;
  readonly silenceSampleCount: number;
  readonly retainedSampleCount: number;
  readonly segments: readonly SoftDeleteEngine03Segment[];
  readonly silenceSourceRanges: readonly SoftDeleteSilenceSourceRange[];
}

export function listSoftDeleteSilenceSourceRanges(
  projection: WordDeletionVirtualProjection,
): readonly SoftDeleteSilenceSourceRange[] {
  const ranges: SoftDeleteSilenceSourceRange[] = [];
  for (const segment of projection.segments) {
    if (segment.kind !== 'silence') continue;
    if (segment.sourceEndFlicks <= segment.sourceStartFlicks) continue;
    ranges.push({
      trackId: segment.trackId,
      decisionId: segment.deletedDecisionId,
      tokenIds: segment.originalTokenIds,
      sourceRange: {
        startFlicks: segment.sourceStartFlicks,
        endFlicks: segment.sourceEndFlicks,
      },
    });
  }
  return ranges;
}

function clampSample(value: number, total: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(total, Math.trunc(value)));
}

/**
 * Builds a deterministic retain/silence plan for one track from the virtual projection.
 * Output sample count equals totalSourceSamples (silence, not ripple).
 */
export function buildSoftDeleteEngine03RenderPlan(params: {
  readonly projection: WordDeletionVirtualProjection;
  readonly trackId: string;
  readonly sampleRate: number;
  readonly totalSourceSamples: number;
}): SoftDeleteEngine03RenderPlan {
  const total = Math.max(0, Math.trunc(params.totalSourceSamples));
  const trackSegments = params.projection.segments.filter(
    (segment) => segment.trackId === params.trackId,
  );
  const silenceSourceRanges = listSoftDeleteSilenceSourceRanges(params.projection).filter(
    (range) => range.trackId === params.trackId,
  );

  if (trackSegments.length === 0 || total === 0 || params.sampleRate <= 0) {
    return {
      trackId: params.trackId,
      sampleRate: params.sampleRate,
      totalSourceSamples: total,
      expectedOutputSamples: total,
      silenceSampleCount: 0,
      retainedSampleCount: total,
      segments:
        total > 0
          ? [
              {
                segmentIndex: 0,
                trackId: params.trackId,
                kind: 'retained',
                sourceStartSample: 0,
                sourceEndSample: total,
                outputStartSample: 0,
                outputEndSample: total,
                sourceStartFlicks: 0,
                sourceEndFlicks: 0,
                outputStartFlicks: 0,
                outputEndFlicks: 0,
                deletedDecisionId: null,
                originalTokenIds: [],
              },
            ]
          : [],
      silenceSourceRanges,
    };
  }

  const ordered = [...trackSegments].sort(
    (a, b) =>
      a.sourceStartFlicks - b.sourceStartFlicks ||
      a.sourceEndFlicks - b.sourceEndFlicks ||
      a.segmentId.localeCompare(b.segmentId),
  );

  const segments: SoftDeleteEngine03Segment[] = [];
  let cursor = 0;
  let silenceSampleCount = 0;
  let segIdx = 0;

  const pushGapRetained = (endSample: number, fromSeg: WordDeletionTimelineSegment | null) => {
    const end = clampSample(endSample, total);
    if (end <= cursor) return;
    segments.push({
      segmentIndex: segIdx++,
      trackId: params.trackId,
      kind: 'retained',
      sourceStartSample: cursor,
      sourceEndSample: end,
      outputStartSample: cursor,
      outputEndSample: end,
      sourceStartFlicks: fromSeg?.sourceStartFlicks ?? 0,
      sourceEndFlicks: fromSeg?.sourceStartFlicks ?? 0,
      outputStartFlicks: fromSeg?.effectiveStartFlicks ?? 0,
      outputEndFlicks: fromSeg?.effectiveStartFlicks ?? 0,
      deletedDecisionId: null,
      originalTokenIds: [],
    });
    cursor = end;
  };

  for (const segment of ordered) {
    const start = clampSample(
      flicksToSamples(segment.sourceStartFlicks, params.sampleRate),
      total,
    );
    const end = clampSample(flicksToSamples(segment.sourceEndFlicks, params.sampleRate), total);
    if (end <= start) continue;

    if (start > cursor) {
      pushGapRetained(start, segment);
    }

    const kind = segment.kind === 'silence' ? 'silence' : 'retained';
    const segStart = Math.max(cursor, start);
    const segEnd = Math.max(segStart, end);
    if (segEnd <= segStart) continue;

    segments.push({
      segmentIndex: segIdx++,
      trackId: params.trackId,
      kind,
      sourceStartSample: segStart,
      sourceEndSample: segEnd,
      outputStartSample: segStart,
      outputEndSample: segEnd,
      sourceStartFlicks: segment.sourceStartFlicks,
      sourceEndFlicks: segment.sourceEndFlicks,
      outputStartFlicks: segment.effectiveStartFlicks,
      outputEndFlicks: segment.effectiveEndFlicks,
      deletedDecisionId: segment.deletedDecisionId,
      originalTokenIds: segment.originalTokenIds,
    });
    if (kind === 'silence') {
      silenceSampleCount += segEnd - segStart;
    }
    cursor = segEnd;
  }

  if (cursor < total) {
    pushGapRetained(total, null);
  }

  const retainedSampleCount = Math.max(0, total - silenceSampleCount);
  return {
    trackId: params.trackId,
    sampleRate: params.sampleRate,
    totalSourceSamples: total,
    expectedOutputSamples: total,
    silenceSampleCount,
    retainedSampleCount,
    segments,
    silenceSourceRanges,
  };
}

/**
 * Zeros PCM samples covered by Engine03 silence segments. Never mutates the input buffer.
 */
export function applySoftDeleteEngine03SilenceToPcm(params: {
  readonly pcm: Float32Array;
  readonly plan: SoftDeleteEngine03RenderPlan;
}): Float32Array {
  if (params.pcm.length === 0 || params.plan.silenceSampleCount === 0) {
    return params.pcm;
  }
  const out = new Float32Array(params.pcm);
  for (const segment of params.plan.segments) {
    if (segment.kind !== 'silence') continue;
    const start = Math.max(0, Math.min(out.length, segment.sourceStartSample));
    const end = Math.max(start, Math.min(out.length, segment.sourceEndSample));
    if (end > start) {
      out.fill(0, start, end);
    }
  }
  return out;
}
