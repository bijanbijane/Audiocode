import type { PersianWordToken } from '../contracts/v1_2';
import { flicksToSeconds, secondsToFlicks } from '../engine/timebase';
import { normalizePersianText } from '../engine/persianText';

export interface InterWordGap {
  beforeTokenId: string | null;
  afterTokenId: string | null;
  startSec: number;
  endSec: number;
  durationSec: number;
  category: 'micro' | 'pause' | 'long-pause' | 'silence';
  trackId: string;
}

export interface PlayheadTranscriptSyncState {
  activeTokenIndex: number;
  activeTokenProgress: number;
  lastPassedTokenIndex: number;
  activeGap: (InterWordGap & { progress: number }) | null;
}

export function computeInterWordGap(
  prev: PersianWordToken | null,
  next: PersianWordToken | null,
  opts?: { totalDurationSec?: number; minPauseSec?: number },
): InterWordGap | null {
  const minPauseSec = opts?.minPauseSec ?? 0.35;
  const startSec = prev ? flicksToSeconds(prev.range.endFlicks) : 0;
  const endSec = next
    ? flicksToSeconds(next.range.startFlicks)
    : Math.max(startSec, opts?.totalDurationSec ?? startSec);
  const durationSec = endSec - startSec;
  if (durationSec < minPauseSec) return null;
  const category: InterWordGap['category'] =
    durationSec >= 1.2 ? 'long-pause' : durationSec >= 0.55 ? 'pause' : 'micro';
  return {
    beforeTokenId: prev?.id ?? null,
    afterTokenId: next?.id ?? null,
    startSec,
    endSec,
    durationSec,
    category,
    trackId: next?.trackId ?? prev?.trackId ?? 'track-host',
  };
}

export function resolvePlayheadTranscriptSync(
  tokens: readonly PersianWordToken[],
  playheadFlicks: number,
  totalDurationSec = 0,
): PlayheadTranscriptSyncState {
  let activeTokenIndex = -1;
  let activeTokenProgress = 0;
  let lastPassedTokenIndex = -1;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const s = tok.range.startFlicks;
    const e = tok.range.endFlicks;
    if (playheadFlicks >= s && playheadFlicks <= e) {
      activeTokenIndex = i;
      activeTokenProgress = e > s ? Math.max(0, Math.min(1, (playheadFlicks - s) / (e - s))) : 1;
      lastPassedTokenIndex = i;
      break;
    }
    if (playheadFlicks > e) {
      lastPassedTokenIndex = i;
    }
  }

  let activeGap: (InterWordGap & { progress: number }) | null = null;
  if (activeTokenIndex === -1 && tokens.length > 0) {
    const prev = lastPassedTokenIndex >= 0 ? tokens[lastPassedTokenIndex] : null;
    const next =
      lastPassedTokenIndex + 1 < tokens.length ? tokens[lastPassedTokenIndex + 1] : null;
    const gap = computeInterWordGap(prev, next, { totalDurationSec, minPauseSec: 0.25 });
    if (gap) {
      const playSec = flicksToSeconds(playheadFlicks);
      if (playSec >= gap.startSec && playSec <= gap.endSec && gap.durationSec > 0) {
        activeGap = {
          ...gap,
          progress: Math.max(0, Math.min(1, (playSec - gap.startSec) / gap.durationSec)),
        };
      }
    }
  }

  return {
    activeTokenIndex,
    activeTokenProgress,
    lastPassedTokenIndex,
    activeGap,
  };
}

export function findTokensInTimeRange(
  tokens: readonly PersianWordToken[],
  startSec: number,
  endSec: number,
): PersianWordToken[] {
  const sF = secondsToFlicks(Math.min(startSec, endSec));
  const eF = secondsToFlicks(Math.max(startSec, endSec));
  return tokens.filter((t) => t.range.endFlicks > sF && t.range.startFlicks < eF);
}

export function findTrackAwareTokensInTimeRange(
  tokens: readonly PersianWordToken[],
  startSec: number,
  endSec: number,
  trackId?: string,
): PersianWordToken[] {
  const inRange = findTokensInTimeRange(tokens, startSec, endSec);
  if (!trackId) return inRange;
  return inRange.filter((t) => t.trackId === trackId);
}

export function resolveSelectionAudioRange(
  tokens: readonly PersianWordToken[],
  selectedIds: readonly string[],
  totalDurationSec = 0,
): { startSec: number; endSec: number; durationSec: number } | null {
  if (selectedIds.length === 0) return null;
  const set = new Set(selectedIds);
  const matched = tokens.filter((t) => set.has(t.id));
  if (matched.length === 0) return null;
  let minF = Infinity;
  let maxF = -Infinity;
  for (const t of matched) {
    if (t.range.startFlicks < minF) minF = t.range.startFlicks;
    if (t.range.endFlicks > maxF) maxF = t.range.endFlicks;
  }
  const startSec = Math.max(0, flicksToSeconds(minF));
  const rawEnd = flicksToSeconds(maxF);
  const endSec = Math.max(startSec, totalDurationSec > 0 ? Math.min(totalDurationSec, rawEnd) : rawEnd);
  return { startSec, endSec, durationSec: Math.max(0, endSec - startSec) };
}

export function searchTranscriptTokens(
  tokens: readonly PersianWordToken[],
  query: string,
): { matchedTokenIds: string[]; matchedTokens: PersianWordToken[] } {
  const q = normalizePersianText(query).toLowerCase();
  if (!q) return { matchedTokenIds: [], matchedTokens: [] };
  const matchedTokens = tokens.filter((t) => {
    const norm = normalizePersianText(`${t.displayText} ${t.normalizedText} ${t.originalText}`).toLowerCase();
    return norm.includes(q);
  });
  return {
    matchedTokenIds: matchedTokens.map((t) => t.id),
    matchedTokens,
  };
}

export function selectContiguousTokenRange(
  tokens: readonly PersianWordToken[],
  anchorIdx: number,
  targetIdx: number,
): string[] {
  if (tokens.length === 0) return [];
  const lo = Math.max(0, Math.min(anchorIdx, targetIdx));
  const hi = Math.min(tokens.length - 1, Math.max(anchorIdx, targetIdx));
  const ids: string[] = [];
  for (let i = lo; i <= hi; i++) {
    ids.push(tokens[i].id);
  }
  return ids;
}

export function reconcileSelectedTokenIds(
  selectedIds: readonly string[],
  tokens: readonly PersianWordToken[],
): string[] {
  if (selectedIds.length === 0) return [];
  const valid = new Set(tokens.map((t) => t.id));
  return selectedIds.filter((id) => valid.has(id));
}

export function shouldBreakTranscriptParagraph(params: {
  currentTurnWordCount: number;
  precedingGap: InterWordGap | null;
  prevWordText: string;
}): boolean {
  if (params.precedingGap && params.precedingGap.durationSec >= 1.4) return true;
  if (params.currentTurnWordCount >= 28 && /[.!?؟]$/.test(params.prevWordText.trim())) return true;
  return params.currentTurnWordCount >= 48;
}
