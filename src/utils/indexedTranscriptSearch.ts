import type { PersianWordToken } from '../contracts/v1_2';
import { normalizePersianSearchQuery } from '../projects/projectLibraryLogic';
import {
  searchTranscriptTokens,
  type TranscriptSearchResult,
} from './transcriptSync';

/**
 * AC-05-011: inverted index over normalized display/original text for O(matches) lookup.
 */
export class IndexedTranscriptSearch {
  private tokens: readonly PersianWordToken[] = [];
  private readonly inverted = new Map<string, number[]>();

  constructor(tokens: readonly PersianWordToken[] = []) {
    this.rebuild(tokens);
  }

  rebuild(tokens: readonly PersianWordToken[]): void {
    this.tokens = tokens;
    this.inverted.clear();
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      const words = new Set<string>();
      for (const field of [token.displayText, token.originalText]) {
        const norm = normalizePersianSearchQuery(field ?? '');
        for (const w of norm.split(' ').filter(Boolean)) words.add(w);
        // Also index compact form without spaces for compound includes.
        if (norm) words.add(norm.replace(/\s+/g, ''));
      }
      for (const w of words) {
        let bucket = this.inverted.get(w);
        if (!bucket) {
          bucket = [];
          this.inverted.set(w, bucket);
        }
        bucket.push(i);
      }
    }
  }

  search(rawQuery: string): TranscriptSearchResult {
    const normalizedQuery = normalizePersianSearchQuery(rawQuery);
    if (!normalizedQuery) {
      return { query: rawQuery, matchedTokenIds: [], matchedIndices: [] };
    }
    const queryWords = normalizedQuery.split(' ').filter(Boolean);
    if (queryWords.length !== 1) {
      // Multi-word keeps parity with existing contiguous/compound matcher.
      return searchTranscriptTokens(this.tokens, rawQuery);
    }

    const needle = queryWords[0];
    const matched = new Set<number>();

    const exact = this.inverted.get(needle);
    if (exact) {
      for (const idx of exact) matched.add(idx);
    }

    // Prefix / substring over unique word keys (bounded by vocabulary size, not N×query scan of tokens).
    for (const [key, indices] of this.inverted) {
      if (key === needle || !key.includes(needle)) continue;
      for (const idx of indices) matched.add(idx);
    }

    // Full-scan fallback only for residual includes that word-split indexing misses
    // (rare; keeps parity with searchTranscriptTokens single-word path).
    if (matched.size === 0) {
      return searchTranscriptTokens(this.tokens, rawQuery);
    }

    const matchedIndices = [...matched].sort((a, b) => a - b);
    return {
      query: rawQuery,
      matchedTokenIds: matchedIndices.map((i) => this.tokens[i].id),
      matchedIndices,
    };
  }
}

export function searchTranscriptTokensIndexed(
  index: IndexedTranscriptSearch,
  rawQuery: string,
): TranscriptSearchResult {
  return index.search(rawQuery);
}

/** Debounce helper for search input (AC-05-011). */
export function createSearchDebouncer(delayMs: number) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    schedule(value: string, apply: (next: string) => void): void {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => apply(value), delayMs);
    },
    cancel(): void {
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
