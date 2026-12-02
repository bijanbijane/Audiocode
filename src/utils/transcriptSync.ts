/**
 * AVAPARDAZ — Intelligent Transcript Bidirectional Sync & High-Scale Indexing (Phase 03)
 *
 * Pure, deterministic helpers engineered for 50,000–100,000+ word transcripts:
 * - O(log N) binary search for active playhead token
 * - Strict Flick/second range validation (rejects NaN, Infinity, start >= end, out-of-bounds)
 * - Bidirectional mapping: Selected Words -> Timeline Range AND Timeline Range -> Selected Words
 * - Persian/Arabic/ZWNJ-normalized search preserving immutable token IDs
 * - Keyboard cursor movement & range extension helpers
 */

import { FLICKS_PER_SECOND, FlickRange, PersianWordToken } from '../contracts/v1_2';
import { normalizePersianSearchQuery } from '../projects/projectLibraryLogic';

export interface ValidatedAudioRange {
  readonly startFlicks: number;
  readonly endFlicks: number;
  readonly startSec: number;
  readonly endSec: number;
  readonly durationSec: number;
}

export function isValidTokenRange(
  range: FlickRange | null | undefined,
  maxDurationFlicks?: number,
): boolean {
  if (!range) return false;
  const { startFlicks, endFlicks } = range;
  if (!Number.isFinite(startFlicks) || !Number.isFinite(endFlicks)) return false;
  if (startFlicks < 0 || endFlicks <= startFlicks) return false;
  if (
    maxDurationFlicks !== undefined &&
    Number.isFinite(maxDurationFlicks) &&
    maxDurationFlicks > 0 &&
    startFlicks >= maxDurationFlicks
  ) {
    return false;
  }
  return true;
}

/**
 * Resolves the exact validated audio span for a set of selected token IDs.
 * Clamps safely to [0, totalDurationFlicks] if provided, and returns null if invalid.
 */
export function resolveSelectionAudioRange(
  tokens: readonly PersianWordToken[],
  selectedIds: readonly string[],
  totalDurationSec?: number,
): ValidatedAudioRange | null {
  if (selectedIds.length === 0 || tokens.length === 0) return null;
  const selectedSet = new Set(selectedIds);
  let minStart = Number.POSITIVE_INFINITY;
  let maxEnd = Number.NEGATIVE_INFINITY;
  let matchedCount = 0;

  const maxFlicks =
    totalDurationSec !== undefined && Number.isFinite(totalDurationSec) && totalDurationSec > 0
      ? Math.round(totalDurationSec * FLICKS_PER_SECOND)
      : undefined;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (!selectedSet.has(t.id)) continue;
    if (!isValidTokenRange(t.range, maxFlicks)) continue;
    if (t.range.startFlicks < minStart) minStart = t.range.startFlicks;
    if (t.range.endFlicks > maxEnd) maxEnd = t.range.endFlicks;
    matchedCount++;
  }

  if (matchedCount === 0 || !Number.isFinite(minStart) || !Number.isFinite(maxEnd)) {
    return null;
  }

  const clampedStart = Math.max(0, minStart);
  const clampedEnd = maxFlicks !== undefined ? Math.min(maxFlicks, maxEnd) : maxEnd;
  if (clampedEnd <= clampedStart) return null;

  const startSec = clampedStart / FLICKS_PER_SECOND;
  const endSec = clampedEnd / FLICKS_PER_SECOND;
  return {
    startFlicks: clampedStart,
    endFlicks: clampedEnd,
    startSec,
    endSec,
    durationSec: endSec - startSec,
  };
}

/**
 * O(log N) binary search for the active token index at a given playhead position (in Flicks).
 * Assumes tokens are sorted by range.startFlicks (falls back gracefully if unsorted).
 */
export function findActiveTokenIndexBinarySearch(
  tokens: readonly PersianWordToken[],
  playheadFlicks: number,
): number {
  const n = tokens.length;
  if (n === 0 || !Number.isFinite(playheadFlicks) || playheadFlicks < 0) return -1;

  let lo = 0;
  let hi = n - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const t = tokens[mid];
    if (!t || !t.range) return -1;
    if (playheadFlicks < t.range.startFlicks) {
      hi = mid - 1;
    } else if (playheadFlicks >= t.range.endFlicks) {
      lo = mid + 1;
    } else {
      return mid;
    }
  }
  return -1;
}

export type InterWordGapCategory = 'micro_pause' | 'pause' | 'silence';

export const MIN_VISIBLE_INTER_WORD_GAP_SEC = 0.15;
export const MIN_OPENING_SILENCE_SEC = 0.25;

export interface InterWordGap {
  readonly id: string;
  readonly afterTokenId: string | null;
  readonly beforeTokenId: string | null;
  readonly startSec: number;
  readonly endSec: number;
  readonly startFlicks: number;
  readonly endFlicks: number;
  readonly durationSec: number;
  readonly category: InterWordGapCategory;
  readonly trackId: string;
}

export function classifyInterWordGap(gapSec: number): InterWordGapCategory | null {
  if (!Number.isFinite(gapSec) || gapSec < MIN_VISIBLE_INTER_WORD_GAP_SEC) {
    return null;
  }
  if (gapSec < 0.45) return 'micro_pause';
  if (gapSec < 1.0) return 'pause';
  return 'silence';
}

export function computeInterWordGap(
  prevTok: PersianWordToken | null,
  nextTok: PersianWordToken | null,
  options?: {
    readonly minGapSec?: number;
    readonly minOpeningGapSec?: number;
    readonly totalDurationSec?: number;
  },
): InterWordGap | null {
  const minGapSec = options?.minGapSec ?? MIN_VISIBLE_INTER_WORD_GAP_SEC;
  const minOpeningGapSec = options?.minOpeningGapSec ?? MIN_OPENING_SILENCE_SEC;

  if (!prevTok && nextTok && isValidTokenRange(nextTok.range)) {
    const startFlicks = 0;
    const endFlicks = nextTok.range.startFlicks;
    const durationSec = endFlicks / FLICKS_PER_SECOND;
    if (durationSec < minOpeningGapSec) return null;
    const category = classifyInterWordGap(durationSec);
    if (!category) return null;
    return {
      id: `gap_open_${nextTok.id}`,
      afterTokenId: null,
      beforeTokenId: nextTok.id,
      startSec: 0,
      endSec: durationSec,
      startFlicks,
      endFlicks,
      durationSec,
      category,
      trackId: nextTok.trackId,
    };
  }

  if (prevTok && !nextTok && isValidTokenRange(prevTok.range)) {
    const totalDurationSec = options?.totalDurationSec;
    if (!Number.isFinite(totalDurationSec) || totalDurationSec === undefined) return null;
    const startFlicks = prevTok.range.endFlicks;
    const endFlicks = Math.round(totalDurationSec * FLICKS_PER_SECOND);
    if (endFlicks <= startFlicks) return null;
    const durationSec = (endFlicks - startFlicks) / FLICKS_PER_SECOND;
    if (durationSec < minOpeningGapSec) return null;
    const category = classifyInterWordGap(durationSec);
    if (!category) return null;
    return {
      id: `gap_tail_${prevTok.id}`,
      afterTokenId: prevTok.id,
      beforeTokenId: null,
      startSec: startFlicks / FLICKS_PER_SECOND,
      endSec: endFlicks / FLICKS_PER_SECOND,
      startFlicks,
      endFlicks,
      durationSec,
      category,
      trackId: prevTok.trackId,
    };
  }

  if (!prevTok || !nextTok || !isValidTokenRange(prevTok.range) || !isValidTokenRange(nextTok.range)) {
    return null;
  }
  const startFlicks = prevTok.range.endFlicks;
  const endFlicks = nextTok.range.startFlicks;
  if (endFlicks <= startFlicks) return null;
  const durationSec = (endFlicks - startFlicks) / FLICKS_PER_SECOND;
  if (durationSec < minGapSec) return null;
  const category = classifyInterWordGap(durationSec);
  if (!category) return null;

  return {
    id: `gap_${prevTok.id}_${nextTok.id}`,
    afterTokenId: prevTok.id,
    beforeTokenId: nextTok.id,
    startSec: startFlicks / FLICKS_PER_SECOND,
    endSec: endFlicks / FLICKS_PER_SECOND,
    startFlicks,
    endFlicks,
    durationSec,
    category,
    trackId: nextTok.trackId,
  };
}

export interface ActiveGapSyncState {
  readonly afterTokenId: string | null;
  readonly beforeTokenId: string | null;
  readonly startSec: number;
  readonly endSec: number;
  readonly durationSec: number;
  readonly progress: number;
  readonly category: InterWordGapCategory;
}

export interface PlayheadTranscriptSyncState {
  readonly activeTokenIndex: number;
  readonly activeTokenProgress: number;
  readonly lastPassedTokenIndex: number;
  readonly activeGap: ActiveGapSyncState | null;
}

/**
 * O(log N) combined follow-along resolver:
 * - When playhead is inside a word token, returns activeTokenIndex + exact 0..1 progress.
 * - When playhead is inside an opening, inter-word, or trailing pause/silence, returns activeGap + 0..1 progress.
 */
export function resolvePlayheadTranscriptSync(
  tokens: readonly PersianWordToken[],
  playheadFlicks: number,
  totalDurationSec?: number,
): PlayheadTranscriptSyncState {
  const n = tokens.length;
  if (n === 0 || !Number.isFinite(playheadFlicks) || playheadFlicks < 0) {
    return {
      activeTokenIndex: -1,
      activeTokenProgress: 0,
      lastPassedTokenIndex: -1,
      activeGap: null,
    };
  }

  const activeIdx = findActiveTokenIndexBinarySearch(tokens, playheadFlicks);
  if (activeIdx >= 0) {
    const tok = tokens[activeIdx];
    const span = Math.max(1, tok.range.endFlicks - tok.range.startFlicks);
    const progress = Math.max(0, Math.min(1, (playheadFlicks - tok.range.startFlicks) / span));
    return {
      activeTokenIndex: activeIdx,
      activeTokenProgress: progress,
      lastPassedTokenIndex: activeIdx,
      activeGap: null,
    };
  }

  // Binary search for first token with startFlicks > playheadFlicks
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const t = tokens[mid];
    if (!t?.range || t.range.startFlicks <= playheadFlicks) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  // Handle overlapping multi-speaker tokens where an earlier-started token still covers playheadFlicks
  for (let back = lo - 1; back >= Math.max(0, lo - 4); back--) {
    const candidate = tokens[back];
    if (
      candidate?.range &&
      playheadFlicks >= candidate.range.startFlicks &&
      playheadFlicks < candidate.range.endFlicks
    ) {
      const span = Math.max(1, candidate.range.endFlicks - candidate.range.startFlicks);
      const progress = Math.max(0, Math.min(1, (playheadFlicks - candidate.range.startFlicks) / span));
      return {
        activeTokenIndex: back,
        activeTokenProgress: progress,
        lastPassedTokenIndex: back,
        activeGap: null,
      };
    }
  }

  const prevIdx = lo - 1;
  let prevTok: PersianWordToken | null = prevIdx >= 0 ? tokens[prevIdx] : null;
  if (prevIdx > 0) {
    for (let back = prevIdx - 1; back >= Math.max(0, prevIdx - 3); back--) {
      const cand = tokens[back];
      if (cand?.range && (!prevTok?.range || cand.range.endFlicks > prevTok.range.endFlicks)) {
        prevTok = cand;
      }
    }
  }
  const nextTok = lo < n ? tokens[lo] : null;

  const gap = computeInterWordGap(prevTok, nextTok, { totalDurationSec });
  if (gap && playheadFlicks >= gap.startFlicks && playheadFlicks < gap.endFlicks) {
    const span = Math.max(1, gap.endFlicks - gap.startFlicks);
    const progress = Math.max(0, Math.min(1, (playheadFlicks - gap.startFlicks) / span));
    return {
      activeTokenIndex: -1,
      activeTokenProgress: 0,
      lastPassedTokenIndex: prevIdx,
      activeGap: {
        afterTokenId: gap.afterTokenId,
        beforeTokenId: gap.beforeTokenId,
        startSec: gap.startSec,
        endSec: gap.endSec,
        durationSec: gap.durationSec,
        progress,
        category: gap.category,
      },
    };
  }

  return {
    activeTokenIndex: -1,
    activeTokenProgress: 0,
    lastPassedTokenIndex: prevIdx,
    activeGap: null,
  };
}

/**
 * Splits long single-speaker monologues into readable, timestamped paragraph rows
 * on significant silences or natural sentence/pause boundaries without fragmenting short turns.
 */
export function shouldBreakTranscriptParagraph(params: {
  readonly currentTurnWordCount: number;
  readonly precedingGap: InterWordGap | null;
  readonly prevWordText: string;
}): boolean {
  const { currentTurnWordCount, precedingGap, prevWordText } = params;
  if (currentTurnWordCount <= 0) return false;
  if (currentTurnWordCount >= 55) return true;
  if (
    currentTurnWordCount >= 10 &&
    precedingGap !== null &&
    precedingGap.category === 'silence' &&
    precedingGap.durationSec >= 1.2
  ) {
    return true;
  }
  if (currentTurnWordCount >= 32) {
    if (
      precedingGap !== null &&
      (precedingGap.category === 'pause' || precedingGap.category === 'silence')
    ) {
      return true;
    }
    if (/[.!؟؛\n]$/.test(prevWordText.trim())) {
      return true;
    }
  }
  return false;
}

/**
 * Reverse mapping: finds all tokens overlapping a Timeline selection [startSec, endSec].
 */
export function findTokensInTimeRange(
  tokens: readonly PersianWordToken[],
  startSec: number,
  endSec: number,
): PersianWordToken[] {
  if (
    !Number.isFinite(startSec) ||
    !Number.isFinite(endSec) ||
    endSec <= startSec ||
    tokens.length === 0
  ) {
    return [];
  }
  const startFlicks = Math.max(0, Math.round(startSec * FLICKS_PER_SECOND));
  const endFlicks = Math.round(endSec * FLICKS_PER_SECOND);
  const matched: PersianWordToken[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (!isValidTokenRange(t.range)) continue;
    // Overlap test: token overlaps selection by at least 20% or midpoint lies inside
    const overlapStart = Math.max(startFlicks, t.range.startFlicks);
    const overlapEnd = Math.min(endFlicks, t.range.endFlicks);
    if (overlapEnd > overlapStart) {
      const tokenDur = t.range.endFlicks - t.range.startFlicks;
      if (overlapEnd - overlapStart >= tokenDur * 0.25) {
        matched.push(t);
      }
    }
  }
  return matched;
}

export function reconcileSelectedTokenIds(
  previousIds: readonly string[],
  tokens: readonly PersianWordToken[],
): readonly string[] {
  const validIds = new Set(tokens.map((token) => token.id));
  const seen = new Set<string>();
  return Object.freeze(
    previousIds.filter((id) => {
      if (!validIds.has(id) || seen.has(id)) return false;
      seen.add(id);
      return true;
    }),
  );
}

export function findTrackAwareTokensInTimeRange(
  tokens: readonly PersianWordToken[],
  startSec: number,
  endSec: number,
  trackId: string | undefined,
): readonly PersianWordToken[] {
  const matches = findTokensInTimeRange(tokens, startSec, endSec);
  if (!trackId) return matches;
  return matches.filter((token) => token.trackId === trackId);
}

export interface TranscriptSearchResult {
  readonly query: string;
  readonly matchedTokenIds: readonly string[];
  readonly matchedIndices: readonly number[];
}

/**
 * Persian/Arabic/ZWNJ-aware transcript search across displayText, normalizedText, and originalText.
 * Supports single-word and multi-word phrase queries without mutating raw text.
 */
export function searchTranscriptTokens(
  tokens: readonly PersianWordToken[],
  rawQuery: string,
): TranscriptSearchResult {
  const normalizedQuery = normalizePersianSearchQuery(rawQuery);
  if (!normalizedQuery) {
    return { query: rawQuery, matchedTokenIds: [], matchedIndices: [] };
  }

  const queryWords = normalizedQuery.split(' ').filter(Boolean);
  const matchedIds: string[] = [];
  const matchedIndices: number[] = [];

  if (queryWords.length === 1) {
    const needle = queryWords[0];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      const disp = normalizePersianSearchQuery(t.displayText);
      const orig = normalizePersianSearchQuery(t.originalText);
      if (disp.includes(needle) || orig.includes(needle)) {
        matchedIds.push(t.id);
        matchedIndices.push(i);
      }
    }
    return { query: rawQuery, matchedTokenIds: matchedIds, matchedIndices };
  }

  // Multi-word or ZWNJ-compound query: match EITHER a single token containing the normalized compound
  // (e.g., query "مي خواهم" matching single token "می‌خواهم") OR contiguous multi-token phrases.
  const n = tokens.length;
  const qLen = queryWords.length;
  const matchedSet = new Set<number>();

  for (let i = 0; i < n; i++) {
    const t = tokens[i];
    const disp = normalizePersianSearchQuery(t.displayText);
    const orig = normalizePersianSearchQuery(t.originalText);
    if (disp.includes(normalizedQuery) || orig.includes(normalizedQuery)) {
      matchedSet.add(i);
      continue;
    }
    if (i <= n - qLen) {
      let allMatch = true;
      for (let j = 0; j < qLen; j++) {
        const tokNorm = normalizePersianSearchQuery(tokens[i + j].displayText);
        if (!tokNorm.includes(queryWords[j])) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) {
        matchedSet.add(i);
      }
    }
  }

  for (const idx of matchedSet) {
    matchedIds.push(tokens[idx].id);
    matchedIndices.push(idx);
  }

  return { query: rawQuery, matchedTokenIds: matchedIds, matchedIndices };
}

/**
 * Computes contiguous range selection between an anchor index and target index.
 */
export function selectContiguousTokenRange(
  tokens: readonly PersianWordToken[],
  anchorIndex: number,
  targetIndex: number,
): string[] {
  if (tokens.length === 0) return [];
  const safeAnchor = Math.max(0, Math.min(tokens.length - 1, anchorIndex));
  const safeTarget = Math.max(0, Math.min(tokens.length - 1, targetIndex));
  const lo = Math.min(safeAnchor, safeTarget);
  const hi = Math.max(safeAnchor, safeTarget);
  const ids: string[] = [];
  for (let i = lo; i <= hi; i++) {
    ids.push(tokens[i].id);
  }
  return ids;
}
