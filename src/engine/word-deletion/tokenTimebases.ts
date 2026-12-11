import type { FlickRange, PersianWordToken } from '../../contracts/v1_2';

/** Timeline / playhead coordinates for a token. */
export function getTokenTimelineRange(token: PersianWordToken): FlickRange {
  return token.range;
}

/**
 * Stable source-audio coordinates for a token.
 * Falls back to `range` for legacy tokens that predate dual timebases.
 */
export function getTokenSourceRange(token: PersianWordToken): FlickRange {
  return token.sourceRange ?? token.range;
}

export function cloneFlickRange(range: FlickRange): FlickRange {
  return {
    startFlicks: range.startFlicks,
    endFlicks: range.endFlicks,
  };
}

/**
 * Rewrites timeline coordinates while freezing source identity.
 * First rewrite materializes `sourceRange` from the pre-cut timeline range when absent.
 */
export function rewriteTokenTimelineRange(
  token: PersianWordToken,
  nextTimelineRange: FlickRange,
  extras?: Partial<PersianWordToken>,
): PersianWordToken {
  return {
    ...token,
    ...extras,
    range: cloneFlickRange(nextTimelineRange),
    sourceRange: cloneFlickRange(getTokenSourceRange(token)),
  };
}

export function cloneTokenPreservingTimebases(token: PersianWordToken): PersianWordToken {
  return {
    ...token,
    range: cloneFlickRange(token.range),
    sourceRange: token.sourceRange ? cloneFlickRange(token.sourceRange) : undefined,
  };
}

/**
 * Rewrites both timeline and source ranges (e.g. WSOLA time-stretch on PCM).
 * Always materializes `sourceRange` so soft-delete decisions stay bindable.
 */
export function rewriteTokenTimebases(
  token: PersianWordToken,
  nextTimelineRange: FlickRange,
  nextSourceRange: FlickRange,
  extras?: Partial<PersianWordToken>,
): PersianWordToken {
  return {
    ...token,
    ...extras,
    range: cloneFlickRange(nextTimelineRange),
    sourceRange: cloneFlickRange(nextSourceRange),
  };
}
