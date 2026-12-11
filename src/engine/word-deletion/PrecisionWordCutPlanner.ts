/**
 * Precision word-cut planner — bridges HAMTA-timed tokens to sample-accurate
 * ripple cuts without inventing phoneme boundaries that do not exist.
 *
 * Reuses EditBoundaryRefiner neighbor-protection margins and refuses cuts when
 * only segment-level / missing timing is available.
 */

import type { FlickRange, PersianWordToken } from '../../contracts/v1_2';
import {
  FLICKS_PER_SECOND,
  type SampleRate,
  TimeMath,
} from '../../contracts/timebase.contract';
import {
  EditBoundaryRefiner,
  createSourceSampleInterval,
  isSupportedSampleRate,
  normalizeTokensToSampleSpans,
  type NormalizedTokenSpan,
} from '../../ai-engine/edit-decision/EditBoundaryRefiner';
import type { SpeechEvent } from '../../ai-engine/speech-events/SpeechEventContracts';
import type { ProtectedSourceInterval } from '../../audio-renderer/AcousticBoundaryAnalysis';

export type PrecisionWordCutStatus =
  | 'READY'
  | 'REJECTED_UNSUPPORTED_SAMPLE_RATE'
  | 'REJECTED_MISSING_TOKEN'
  | 'REJECTED_INVALID_RANGE'
  | 'REJECTED_INSUFFICIENT_TIMING'
  | 'REJECTED_UNSAFE_NEIGHBOR'
  | 'REJECTED_REFINER';

export interface PrecisionWordCutPlan {
  readonly status: PrecisionWordCutStatus;
  readonly tokenId: string;
  readonly trackId: string;
  readonly originalRange: FlickRange;
  readonly refinedCutRange: FlickRange | null;
  readonly measurementBasis: string | null;
  readonly boundaryConfidence: string | null;
  readonly protectedNeighborIntervals: readonly ProtectedSourceInterval[];
  readonly warnings: readonly string[];
  readonly rejectionReason: string | null;
}

function buildSpeechEventForToken(params: {
  readonly token: PersianWordToken;
  readonly sampleRate: SampleRate;
}): SpeechEvent {
  const startSec = TimeMath.flicksToSeconds(params.token.range.startFlicks);
  const endSec = TimeMath.flicksToSeconds(params.token.range.endFlicks);
  const timingPrecision =
    params.token.alignmentPrecision === 'segment_anchored' ||
    params.token.alignmentPrecision === 'distributed_segment' ||
    params.token.alignmentGranularity === 'SEGMENT_LEVEL'
      ? 'SEGMENT_ONLY'
      : params.token.timingValid === false ||
          params.token.alignmentPrecision === 'missing' ||
          params.token.alignmentGranularity === 'TIMING_UNAVAILABLE'
        ? 'NONE'
        : 'WORD';

  return {
    eventId: `precision-cut:${params.token.id}`,
    trackId: params.token.trackId,
    category: 'FILLER',
    subtype: 'DISCOURSE_FILLER',
    detectionState: 'DETECTED',
    startSec,
    endSec,
    durationSec: Math.max(0, endSec - startSec),
    startFlicks: params.token.range.startFlicks,
    endFlicks: params.token.range.endFlicks,
    durationFlicks: Math.max(0, params.token.range.endFlicks - params.token.range.startFlicks),
    relatedTokenIds: [params.token.id],
    relatedText: params.token.displayText || params.token.originalText,
    detectionMethod: 'HEURISTIC_LINGUISTIC',
    confidence: Number.isFinite(params.token.confidence) ? params.token.confidence : 0.5,
    uncertaintyState: timingPrecision === 'WORD' ? 'MODERATE_UNCERTAINTY' : 'HIGH_UNCERTAINTY',
    scores: {
      acousticScore: null,
      linguisticScore: Number.isFinite(params.token.confidence) ? params.token.confidence : 0.5,
      ruleEvidenceCount: 1,
      modelTokenConfidence: Number.isFinite(params.token.confidence) ? params.token.confidence : null,
      combinedDecisionScore: Number.isFinite(params.token.confidence) ? params.token.confidence : 0.5,
      calibratedProbability: null,
      scoreCalibrationStatus: 'UNCALIBRATED_HEURISTIC',
      conflicts: Object.freeze([]),
    },
    provenance: {
      engineVersion: 'hamta-precision-cut-v1',
      thresholdConfigVersion: 'precision-cut-v1',
      detectorModule: 'PrecisionWordCutPlanner',
      capabilityMode: 'heuristic',
      evaluatedSampleRate: params.sampleRate,
      timingPrecision,
      hasIncompleteTimestamps: timingPrecision !== 'WORD',
      notes: Object.freeze(['Built from HAMTA/ASR token range for destructive word cut planning.']),
    },
    eligibleForEditSuggestion: timingPrecision === 'WORD',
    requiresHumanReview: timingPrecision !== 'WORD',
    explanationFa: 'برنامه برش واژه‌ای مبتنی بر زمان‌بندی هم‌ترازی.',
  };
}

function buildProtectedNeighbors(
  spans: readonly NormalizedTokenSpan[],
  target: NormalizedTokenSpan,
): ProtectedSourceInterval[] {
  const protectedIntervals: ProtectedSourceInterval[] = [];
  for (const span of spans) {
    if (span.tokenId === target.tokenId || span.trackId !== target.trackId) continue;
    if (span.endSample <= target.startSample || span.startSample >= target.endSample) {
      // Adjacent (within 80 ms @ span sample rate approximation handled by caller distance)
      const gapBefore = target.startSample - span.endSample;
      const gapAfter = span.startSample - target.endSample;
      if ((gapBefore >= 0 && gapBefore <= 3840) || (gapAfter >= 0 && gapAfter <= 3840)) {
        protectedIntervals.push({
          startSample: span.startSample,
          endSample: span.endSample,
          trackId: span.trackId,
          kind: 'WORD',
        });
      }
    }
  }
  return protectedIntervals;
}

/**
 * Plans a sample-accurate word deletion cut that preserves neighboring speech.
 */
export function planPrecisionWordCut(params: {
  readonly tokens: readonly PersianWordToken[];
  readonly tokenId: string;
  readonly sampleRate: number;
  readonly totalSourceSamples: number;
}): PrecisionWordCutPlan {
  const token = params.tokens.find((candidate) => candidate.id === params.tokenId);
  if (!token) {
    return {
      status: 'REJECTED_MISSING_TOKEN',
      tokenId: params.tokenId,
      trackId: '',
      originalRange: { startFlicks: 0, endFlicks: 0 },
      refinedCutRange: null,
      measurementBasis: null,
      boundaryConfidence: null,
      protectedNeighborIntervals: [],
      warnings: [],
      rejectionReason: 'Unknown transcript token.',
    };
  }

  const originalRange: FlickRange = {
    startFlicks: token.range.startFlicks,
    endFlicks: token.range.endFlicks,
  };

  if (!isSupportedSampleRate(params.sampleRate)) {
    return {
      status: 'REJECTED_UNSUPPORTED_SAMPLE_RATE',
      tokenId: token.id,
      trackId: token.trackId,
      originalRange,
      refinedCutRange: null,
      measurementBasis: null,
      boundaryConfidence: null,
      protectedNeighborIntervals: [],
      warnings: [],
      rejectionReason: `Unsupported sample rate: ${params.sampleRate}`,
    };
  }

  const sampleRate = params.sampleRate;
  if (
    !Number.isSafeInteger(token.range.startFlicks) ||
    !Number.isSafeInteger(token.range.endFlicks) ||
    token.range.endFlicks <= token.range.startFlicks
  ) {
    return {
      status: 'REJECTED_INVALID_RANGE',
      tokenId: token.id,
      trackId: token.trackId,
      originalRange,
      refinedCutRange: null,
      measurementBasis: null,
      boundaryConfidence: null,
      protectedNeighborIntervals: [],
      warnings: [],
      rejectionReason: 'Token Flick range is invalid.',
    };
  }

  const spans = normalizeTokensToSampleSpans(params.tokens, sampleRate);
  const targetSpan = spans.find((span) => span.tokenId === token.id);
  if (!targetSpan || targetSpan.endSample <= targetSpan.startSample) {
    return {
      status: 'REJECTED_INVALID_RANGE',
      tokenId: token.id,
      trackId: token.trackId,
      originalRange,
      refinedCutRange: null,
      measurementBasis: null,
      boundaryConfidence: null,
      protectedNeighborIntervals: [],
      warnings: [],
      rejectionReason: 'Unable to map token range to source samples.',
    };
  }

  const protectedNeighborIntervals = buildProtectedNeighbors(spans, targetSpan);
  const event = buildSpeechEventForToken({ token, sampleRate });
  const refined = EditBoundaryRefiner.refine({
    event,
    operation: 'REMOVE_FILLER',
    sampleRate,
    totalSourceSamples: params.totalSourceSamples,
    tokenSpans: spans,
  });

  if (!refined.valid) {
    return {
      status: 'REJECTED_REFINER',
      tokenId: token.id,
      trackId: token.trackId,
      originalRange,
      refinedCutRange: null,
      measurementBasis: refined.measurementBasis,
      boundaryConfidence: refined.boundaryConfidence,
      protectedNeighborIntervals,
      warnings: refined.warnings,
      rejectionReason: refined.rejectionReason ?? 'Boundary refiner rejected the cut.',
    };
  }

  if (
    refined.measurementBasis === 'UNKNOWN' ||
    refined.measurementBasis === 'ESTIMATED_HEURISTIC' ||
    refined.proposedInterval === null
  ) {
    return {
      status: 'REJECTED_INSUFFICIENT_TIMING',
      tokenId: token.id,
      trackId: token.trackId,
      originalRange,
      refinedCutRange: null,
      measurementBasis: refined.measurementBasis,
      boundaryConfidence: refined.boundaryConfidence,
      protectedNeighborIntervals,
      warnings: refined.warnings,
      rejectionReason:
        refined.warnings[0] ??
        'Word-level acoustic timing is insufficient for a safe precision cut.',
    };
  }

  // Never expand into protected neighbor interiors.
  let cutStart = refined.proposedInterval.startSample;
  let cutEnd = refined.proposedInterval.endSample;
  for (const neighbor of protectedNeighborIntervals) {
    if (neighbor.endSample > cutStart && neighbor.endSample <= cutEnd && neighbor.startSample < cutStart) {
      cutStart = Math.max(cutStart, neighbor.endSample);
    }
    if (neighbor.startSample < cutEnd && neighbor.startSample >= cutStart && neighbor.endSample > cutEnd) {
      cutEnd = Math.min(cutEnd, neighbor.startSample);
    }
    if (neighbor.startSample >= cutStart && neighbor.endSample <= cutEnd) {
      return {
        status: 'REJECTED_UNSAFE_NEIGHBOR',
        tokenId: token.id,
        trackId: token.trackId,
        originalRange,
        refinedCutRange: null,
        measurementBasis: refined.measurementBasis,
        boundaryConfidence: refined.boundaryConfidence,
        protectedNeighborIntervals,
        warnings: [
          ...refined.warnings,
          `Cut would delete protected neighbor interval on track ${neighbor.trackId}.`,
        ],
        rejectionReason: 'Refined cut intersects a protected neighboring word.',
      };
    }
  }

  if (cutEnd - cutStart < Math.round(sampleRate * 0.02)) {
    return {
      status: 'REJECTED_UNSAFE_NEIGHBOR',
      tokenId: token.id,
      trackId: token.trackId,
      originalRange,
      refinedCutRange: null,
      measurementBasis: refined.measurementBasis,
      boundaryConfidence: refined.boundaryConfidence,
      protectedNeighborIntervals,
      warnings: refined.warnings,
      rejectionReason: 'After neighbor protection, removable span is shorter than 20ms.',
    };
  }

  const safeInterval = createSourceSampleInterval(cutStart, cutEnd, sampleRate);
  return {
    status: 'READY',
    tokenId: token.id,
    trackId: token.trackId,
    originalRange,
    refinedCutRange: {
      startFlicks: safeInterval.startFlicks,
      endFlicks: safeInterval.endFlicks,
    },
    measurementBasis: refined.measurementBasis,
    boundaryConfidence: refined.boundaryConfidence,
    protectedNeighborIntervals,
    warnings: refined.warnings,
    rejectionReason: null,
  };
}

/** Convert integer sample indices to FlickRange using the editing buffer sample rate. */
export function sampleIntervalToFlickRange(
  startSample: number,
  endSample: number,
  sampleRate: SampleRate,
): FlickRange {
  return {
    startFlicks: TimeMath.samplesToFlicks(startSample, sampleRate),
    endFlicks: TimeMath.samplesToFlicks(endSample, sampleRate),
  };
}

export function flicksPerSample(sampleRate: SampleRate): number {
  return FLICKS_PER_SECOND / sampleRate;
}

export interface PrecisionMultiWordCutPlan {
  readonly status: PrecisionWordCutStatus | 'READY';
  readonly trackId: string;
  readonly tokenIds: readonly string[];
  readonly combinedText: string;
  readonly refinedCutRange: FlickRange | null;
  readonly rejectionReason: string | null;
  readonly warnings: readonly string[];
}

/**
 * Plans a sample-accurate multi-word cut by refining each selected word and
 * unioning the safe intervals. Refuses when any selected token lacks word timing.
 */
export function planPrecisionMultiWordCut(params: {
  readonly tokens: readonly PersianWordToken[];
  readonly tokenIds: readonly string[];
  readonly sampleRate: number;
  readonly totalSourceSamples: number;
}): PrecisionMultiWordCutPlan {
  if (params.tokenIds.length === 0) {
    return {
      status: 'REJECTED_MISSING_TOKEN',
      trackId: '',
      tokenIds: [],
      combinedText: '',
      refinedCutRange: null,
      rejectionReason: 'No tokens selected.',
      warnings: [],
    };
  }

  const selected = params.tokenIds
    .map((tokenId) => params.tokens.find((token) => token.id === tokenId))
    .filter((token): token is PersianWordToken => Boolean(token));
  if (selected.length === 0) {
    return {
      status: 'REJECTED_MISSING_TOKEN',
      trackId: '',
      tokenIds: params.tokenIds,
      combinedText: '',
      refinedCutRange: null,
      rejectionReason: 'Selected tokens were not found.',
      warnings: [],
    };
  }

  const trackId = selected[0].trackId;
  const sameTrack = selected
    .filter((token) => token.trackId === trackId)
    .sort((a, b) => a.range.startFlicks - b.range.startFlicks);
  const combinedText = sameTrack.map((token) => token.displayText).join(' ');
  const warnings: string[] = [];
  let unionStart: number | null = null;
  let unionEnd: number | null = null;

  for (const token of sameTrack) {
    const plan = planPrecisionWordCut({
      tokens: params.tokens,
      tokenId: token.id,
      sampleRate: params.sampleRate,
      totalSourceSamples: params.totalSourceSamples,
    });
    if (plan.status !== 'READY' || !plan.refinedCutRange) {
      return {
        status: plan.status,
        trackId,
        tokenIds: sameTrack.map((item) => item.id),
        combinedText,
        refinedCutRange: null,
        rejectionReason:
          plan.rejectionReason ??
          'One or more selected words lack sample-accurate timing for a safe cut.',
        warnings: [...warnings, ...plan.warnings],
      };
    }
    warnings.push(...plan.warnings);
    unionStart =
      unionStart === null
        ? plan.refinedCutRange.startFlicks
        : Math.min(unionStart, plan.refinedCutRange.startFlicks);
    unionEnd =
      unionEnd === null
        ? plan.refinedCutRange.endFlicks
        : Math.max(unionEnd, plan.refinedCutRange.endFlicks);
  }

  if (unionStart === null || unionEnd === null || unionEnd <= unionStart) {
    return {
      status: 'REJECTED_INVALID_RANGE',
      trackId,
      tokenIds: sameTrack.map((item) => item.id),
      combinedText,
      refinedCutRange: null,
      rejectionReason: 'Refined multi-word cut range is empty.',
      warnings,
    };
  }

  return {
    status: 'READY',
    trackId,
    tokenIds: sameTrack.map((item) => item.id),
    combinedText,
    refinedCutRange: { startFlicks: unionStart, endFlicks: unionEnd },
    rejectionReason: null,
    warnings,
  };
}
