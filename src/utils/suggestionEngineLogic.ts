import type { PersianWordToken, SmartRecommendation } from '../contracts/v1_2';
import { flicksToSeconds } from '../engine/timebase';
import type { SuggestionCategoryFilter, SuggestionSortOrder } from '../settings/settingsStore';

export type SuggestionCategory4 = 'filler' | 'pause' | 'repetition' | 'breath';
export type ReviewLifecycleState =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'applied'
  | 'stale'
  | 'conflict';

export interface AnalyzedSuggestionItem {
  recommendation: SmartRecommendation;
  category: SuggestionCategory4;
  lifecycle: ReviewLifecycleState;
  startSec: number;
  endSec: number;
  durationSec: number;
  isRangeValid: boolean;
  conflictingIds: string[];
  contextBefore: string;
  contextInside: string;
  contextAfter: string;
}

export interface SuggestionEditPlan {
  applicableItems: AnalyzedSuggestionItem[];
  canExecute: boolean;
  totalRemovalSec: number;
  conflictCount: number;
  staleCount: number;
  invalidRangeCount: number;
}

export function computeDeduplicatedDurationSec(
  intervals: readonly { startSec: number; endSec: number }[],
): number {
  const valid = intervals
    .filter(
      (interval) =>
        Number.isFinite(interval.startSec) &&
        Number.isFinite(interval.endSec) &&
        interval.endSec > interval.startSec,
    )
    .sort((a, b) => a.startSec - b.startSec);

  if (valid.length === 0) return 0;
  let total = 0;
  let currentStart = valid[0].startSec;
  let currentEnd = valid[0].endSec;

  for (let index = 1; index < valid.length; index++) {
    const interval = valid[index];
    if (interval.startSec <= currentEnd) {
      currentEnd = Math.max(currentEnd, interval.endSec);
    } else {
      total += currentEnd - currentStart;
      currentStart = interval.startSec;
      currentEnd = interval.endSec;
    }
  }

  return Number((total + currentEnd - currentStart).toFixed(4));
}

function classifyCategory(rec: SmartRecommendation): SuggestionCategory4 {
  switch (rec.kind) {
    case 'long-pause':
      return 'pause';
    case 'repetition':
      return 'repetition';
    case 'crosstalk-bleed':
      return 'breath';
    case 'standalone-filler':
    case 'co-articulated-filler':
    default:
      return rec.relatedText.includes('نفس') || rec.reasonFa.includes('نفس') ? 'breath' : 'filler';
  }
}

export function analyzeSuggestionsForReview(params: {
  recommendations: SmartRecommendation[];
  approvedIds: Set<string>;
  tokens: PersianWordToken[];
  durationSec: number;
}): AnalyzedSuggestionItem[] {
  const { recommendations, approvedIds, tokens, durationSec } = params;
  const items: AnalyzedSuggestionItem[] = recommendations.map((rec) => {
    const startSec = flicksToSeconds(rec.range.startFlicks);
    const endSec = flicksToSeconds(rec.range.endFlicks);
    const dur = Math.max(0, endSec - startSec);
    const isRangeValid =
      Number.isFinite(startSec) &&
      Number.isFinite(endSec) &&
      endSec > startSec &&
      (durationSec <= 0 || endSec <= durationSec + 0.25);

    const beforeTokens = tokens
      .filter((t) => flicksToSeconds(t.range.endFlicks) <= startSec + 0.05)
      .slice(-4);
    const insideTokens = tokens.filter(
      (t) =>
        flicksToSeconds(t.range.endFlicks) > startSec &&
        flicksToSeconds(t.range.startFlicks) < endSec,
    );
    const afterTokens = tokens
      .filter((t) => flicksToSeconds(t.range.startFlicks) >= endSec - 0.05)
      .slice(0, 4);

    let lifecycle: ReviewLifecycleState = 'pending';
    if (rec.status === 'Accepted') lifecycle = 'applied';
    else if (rec.status === 'Rejected') lifecycle = 'rejected';
    else if (rec.status === 'Invalidated' || rec.status === 'Superseded' || !isRangeValid) {
      lifecycle = 'stale';
    } else if (approvedIds.has(rec.id)) {
      lifecycle = 'approved';
    }

    return {
      recommendation: rec,
      category: classifyCategory(rec),
      lifecycle,
      startSec,
      endSec,
      durationSec: dur,
      isRangeValid,
      conflictingIds: [],
      contextBefore: beforeTokens.map((t) => t.displayText).join(' '),
      contextInside: insideTokens.map((t) => t.displayText).join(' ') || rec.relatedText,
      contextAfter: afterTokens.map((t) => t.displayText).join(' '),
    };
  });

  // Detect overlapping approved items
  const approved = items.filter((i) => i.lifecycle === 'approved');
  for (let i = 0; i < approved.length; i++) {
    for (let j = i + 1; j < approved.length; j++) {
      const a = approved[i];
      const b = approved[j];
      if (a.startSec < b.endSec && b.startSec < a.endSec) {
        a.conflictingIds.push(b.recommendation.id);
        b.conflictingIds.push(a.recommendation.id);
        a.lifecycle = 'conflict';
        b.lifecycle = 'conflict';
      }
    }
  }

  return items;
}

export function filterAndSortAnalyzedSuggestions(
  items: AnalyzedSuggestionItem[],
  filter: {
    category: SuggestionCategoryFilter;
    status: 'all' | ReviewLifecycleState;
    query: string;
    sortBy: SuggestionSortOrder;
  },
): AnalyzedSuggestionItem[] {
  const q = filter.query.trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (filter.category !== 'all' && item.category !== filter.category) return false;
    if (filter.status !== 'all' && item.lifecycle !== filter.status) return false;
    if (q) {
      const hay = `${item.recommendation.relatedText} ${item.recommendation.reasonFa}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    switch (filter.sortBy) {
      case 'confidence':
        return b.recommendation.confidence - a.recommendation.confidence;
      case 'duration':
        return b.durationSec - a.durationSec;
      case 'time':
      default:
        return a.startSec - b.startSec;
    }
  });
}

export function buildSuggestionEditPlan(
  items: AnalyzedSuggestionItem[],
  approvedIds: Set<string>,
): SuggestionEditPlan {
  const selected = items.filter((i) => approvedIds.has(i.recommendation.id));
  const conflictCount = selected.filter((i) => i.lifecycle === 'conflict').length;
  const staleCount = selected.filter((i) => i.lifecycle === 'stale').length;
  const invalidRangeCount = selected.filter((i) => !i.isRangeValid).length;
  const applicableItems = selected.filter(
    (i) => i.lifecycle === 'approved' && i.isRangeValid && i.conflictingIds.length === 0,
  );
  const rippleIntervals = applicableItems
    .filter((item) => item.recommendation.recommendedMode === 'sync-locked-ripple-cut')
    .map((item) => ({ startSec: item.startSec, endSec: item.endSec }));
  const totalRemovalSec = computeDeduplicatedDurationSec(rippleIntervals);

  return {
    applicableItems,
    canExecute: applicableItems.length > 0 && conflictCount === 0 && invalidRangeCount === 0,
    totalRemovalSec,
    conflictCount,
    staleCount,
    invalidRangeCount,
  };
}
