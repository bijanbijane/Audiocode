import type { TimestampGranularity } from './CoreAsrContracts';

export interface SegmentTimingLike {
  readonly text?: string | null;
  readonly timestampGranularity?: TimestampGranularity | string | null;
  readonly words?: ReadonlyArray<{ readonly word?: string | null }> | null;
}

export interface AggregateTimingResult {
  readonly timestampGranularity: TimestampGranularity;
  /** Fraction of non-empty segments that carry valid word timings (0..1). */
  readonly wordTimingCoverage: number;
  readonly nonEmptySegmentCount: number;
  readonly wordTimedSegmentCount: number;
}

function segmentHasValidWordTiming(seg: SegmentTimingLike): boolean {
  const words = seg.words;
  if (!words || words.length === 0) return false;
  return words.some((w) => typeof w?.word === 'string' && w.word.trim().length > 0);
}

function segmentNonEmpty(seg: SegmentTimingLike): boolean {
  return typeof seg.text === 'string' && seg.text.trim().length > 0;
}

/**
 * AC-07-010: global WORD only when every non-empty segment has valid word timings.
 * Otherwise MIXED (partial coverage) or SEGMENT / TIMING_UNAVAILABLE.
 */
export function aggregateTimestampGranularity(
  segments: ReadonlyArray<SegmentTimingLike>,
): AggregateTimingResult {
  const nonEmpty = segments.filter(segmentNonEmpty);
  const wordTimed = nonEmpty.filter(segmentHasValidWordTiming);
  const coverage = nonEmpty.length === 0 ? 0 : wordTimed.length / nonEmpty.length;

  if (nonEmpty.length === 0) {
    return {
      timestampGranularity: 'TIMING_UNAVAILABLE',
      wordTimingCoverage: 0,
      nonEmptySegmentCount: 0,
      wordTimedSegmentCount: 0,
    };
  }
  if (wordTimed.length === 0) {
    return {
      timestampGranularity: 'SEGMENT',
      wordTimingCoverage: 0,
      nonEmptySegmentCount: nonEmpty.length,
      wordTimedSegmentCount: 0,
    };
  }
  if (wordTimed.length === nonEmpty.length) {
    return {
      timestampGranularity: 'WORD',
      wordTimingCoverage: 1,
      nonEmptySegmentCount: nonEmpty.length,
      wordTimedSegmentCount: wordTimed.length,
    };
  }
  return {
    timestampGranularity: 'MIXED',
    wordTimingCoverage: coverage,
    nonEmptySegmentCount: nonEmpty.length,
    wordTimedSegmentCount: wordTimed.length,
  };
}

/** Consumers that only read the global field must not treat MIXED/SEGMENT as fully word-timed. */
export function isFullyWordTimedResult(
  result: Pick<AggregateTimingResult, 'timestampGranularity' | 'wordTimingCoverage'>,
): boolean {
  return result.timestampGranularity === 'WORD' && result.wordTimingCoverage >= 1;
}
