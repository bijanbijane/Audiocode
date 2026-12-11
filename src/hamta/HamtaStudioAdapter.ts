/**
 * HAMTA Studio Adapter — Translates canonical HAMTA `AlignmentResult` payloads to/from
 * `PersianWordToken[]` studio timeline tokens while strictly enforcing honest provenance,
 * segment-only guardrails, and orthographic vs. lexical edit reconciliation.
 */

import type { PersianWordToken } from '../contracts/v1_2';
import { isGenuineAcousticWordToken } from '../utils/exportProjection';
import {
  type AlignedWord,
  type AlignmentResult,
  type AlignmentSegment,
  normalizePersianAlignmentForm,
  normalizeWordForMatching,
} from './HamtaAlignmentEngine';

export interface BuildStudioTokensFromHamtaParams {
  readonly hamtaResult: AlignmentResult;
  readonly trackId: string;
  readonly speakerName: string;
  readonly allowSegmentNavigationMarkers?: boolean;
}

function findEnclosingSegment(
  wordId: string,
  segments: readonly AlignmentSegment[],
): AlignmentSegment | null {
  for (const seg of segments) {
    if (seg.wordIds.includes(wordId)) return seg;
  }
  return null;
}

function acousticDurationFieldsFromWarnings(
  warnings: readonly string[],
): Pick<PersianWordToken, 'isStretchedVowel' | 'acousticDurationClass'> {
  if (warnings.some((note) => note.includes('ELONGATED'))) {
    return { isStretchedVowel: true, acousticDurationClass: 'ELONGATED' };
  }
  if (warnings.some((note) => note.includes('RAPID'))) {
    return { isStretchedVowel: false, acousticDurationClass: 'RAPID' };
  }
  if (warnings.some((note) => note.includes('SHORTENED'))) {
    return { isStretchedVowel: false, acousticDurationClass: 'SHORTENED' };
  }
  return { isStretchedVowel: false, acousticDurationClass: 'NOMINAL' };
}

/**
 * Converts a `HamtaAlignmentEngine` result into `PersianWordToken[]` for the editor & waveform.
 * Strictly forbids creating `WORD_LEVEL` / `timingValid: true` tokens unless HAMTA actually
 * resolved acoustic word/token boundaries.
 */
export function buildStudioTokensFromHamtaResult(
  params: BuildStudioTokensFromHamtaParams,
): PersianWordToken[] {
  const { hamtaResult, trackId, speakerName } = params;
  const allowSegmentMarkers = params.allowSegmentNavigationMarkers !== false;
  const isWordOrTokenBackend =
    hamtaResult.effectiveGranularity === 'WORD_LEVEL' ||
    hamtaResult.effectiveGranularity === 'TOKEN_LEVEL';

  const precisionForBackend: PersianWordToken['alignmentPrecision'] =
    hamtaResult.backendMode === 'CTC_VITERBI_LOGPROBS'
      ? 'ctc_frame_aligned'
      : 'forced_aligned';

  return hamtaResult.words.map((w: AlignedWord, idx: number): PersianWordToken => {
    const id = `hamta_${hamtaResult.requestId}_${idx}_${w.wordId}`;
    // Prefer source-timeline coordinates when resampling lineage remapped frames
    // off the processing buffer (matches HamtaAdapters / cutting buffer Fs).
    const preferSourceRange = (rangeAcoustic: NonNullable<AlignedWord['acousticRange']>, rangeSource: AlignedWord['sourceRange']) =>
      rangeSource ?? rangeAcoustic;

    if (isWordOrTokenBackend && w.status === 'ALIGNED' && w.acousticRange) {
      const timingRange = preferSourceRange(w.acousticRange, w.sourceRange);
      const hasScore = w.rawModelScore !== null && Number.isFinite(w.rawModelScore);
      return {
        id,
        trackId,
        speakerName,
        originalText: w.originalSurface,
        normalizedText: w.normalizedForm,
        displayText: w.originalSurface,
        range: {
          startFlicks: timingRange.startFlicks,
          endFlicks: timingRange.endFlicks,
        },
        confidence: hasScore ? w.rawModelScore! : 0,
        confidenceAvailable: hasScore,
        timingValid: true,
        alignmentSource: 'ForcedAlignment',
        alignmentGranularity:
          w.granularity === 'TOKEN_LEVEL' ? 'TOKEN_LEVEL' : 'WORD_LEVEL',
        alignmentPrecision: precisionForBackend,
        alignmentStatus: 'ALIGNED',
        alignmentProvenance: `HAMTA_${hamtaResult.backendMode}`,
        rawPreserved: true,
        ...acousticDurationFieldsFromWarnings(w.warnings),
      };
    }

    const enclosingSeg = findEnclosingSegment(w.wordId, hamtaResult.segments);
    if (
      hamtaResult.effectiveGranularity === 'SEGMENT_LEVEL' &&
      allowSegmentMarkers &&
      enclosingSeg?.acousticRange
    ) {
      const timingRange = preferSourceRange(enclosingSeg.acousticRange, enclosingSeg.sourceRange);
      return {
        id,
        trackId,
        speakerName,
        originalText: w.originalSurface,
        normalizedText: w.normalizedForm,
        displayText: w.originalSurface,
        range: {
          startFlicks: timingRange.startFlicks,
          endFlicks: timingRange.endFlicks,
        },
        confidence: 0,
        confidenceAvailable: false,
        timingValid: false,
        alignmentSource: 'SegmentAnchored',
        alignmentGranularity: 'SEGMENT_LEVEL',
        alignmentPrecision: 'segment_anchored',
        alignmentStatus: w.status === 'AMBIGUOUS' ? 'AMBIGUOUS' : 'PARTIALLY_ALIGNED',
        alignmentProvenance: `HAMTA_${hamtaResult.backendMode}`,
        rawPreserved: true,
      };
    }

    return {
      id,
      trackId,
      speakerName,
      originalText: w.originalSurface,
      normalizedText: w.normalizedForm,
      displayText: w.originalSurface,
      range: { startFlicks: 0, endFlicks: 0 },
      confidence: 0,
      confidenceAvailable: false,
      timingValid: false,
      alignmentSource: 'ForcedAlignment',
      alignmentGranularity: 'TIMING_UNAVAILABLE',
      alignmentPrecision: 'missing',
      alignmentStatus:
        w.status === 'AMBIGUOUS'
          ? 'AMBIGUOUS'
          : hamtaResult.mismatchSuspected
            ? 'TRANSCRIPT_MISMATCH_SUSPECTED'
            : 'TIMING_UNAVAILABLE',
      alignmentProvenance: `HAMTA_${hamtaResult.backendMode}`,
      rawPreserved: true,
    };
  });
}

/**
 * Merges SHAHAB ASR tokens (preserving IDs, verbatim text, speaker, and linguistic metadata)
 * with HAMTA acoustic alignment results without overwriting existing valid word timing if HAMTA
 * ran in segment-only mode.
 */
export function mergeShahabAsrTokensWithHamta(params: {
  readonly shahabTokens: readonly PersianWordToken[];
  readonly hamtaResult: AlignmentResult;
}): PersianWordToken[] {
  const { shahabTokens, hamtaResult } = params;
  if (shahabTokens.length === 0) return [];

  const isWordOrTokenBackend =
    hamtaResult.effectiveGranularity === 'WORD_LEVEL' ||
    hamtaResult.effectiveGranularity === 'TOKEN_LEVEL';

  if (!isWordOrTokenBackend) {
    // Do not downgrade genuinely timed ASR tokens into segment-anchored markers
    const segs = hamtaResult.segments;
    return shahabTokens.map((tok, idx): PersianWordToken => {
      if (isGenuineAcousticWordToken(tok)) {
        return tok;
      }
      const matchedHamta = hamtaResult.words[idx];
      const seg = matchedHamta
        ? findEnclosingSegment(matchedHamta.wordId, segs)
        : segs[Math.min(segs.length - 1, Math.floor((idx * segs.length) / Math.max(1, shahabTokens.length)))];
      if (hamtaResult.effectiveGranularity === 'SEGMENT_LEVEL' && seg?.acousticRange) {
        const timingRange = seg.sourceRange ?? seg.acousticRange;
        return {
          ...tok,
          range: {
            startFlicks: timingRange.startFlicks,
            endFlicks: timingRange.endFlicks,
          },
          timingValid: false,
          confidenceAvailable: false,
          alignmentSource: 'SegmentAnchored',
          alignmentGranularity: 'SEGMENT_LEVEL',
          alignmentPrecision: 'segment_anchored',
          alignmentStatus: 'PARTIALLY_ALIGNED',
          alignmentProvenance: `HAMTA_${hamtaResult.backendMode}`,
        };
      }
      return {
        ...tok,
        timingValid: false,
        alignmentGranularity: 'TIMING_UNAVAILABLE',
        alignmentPrecision: 'missing',
        alignmentStatus: hamtaResult.mismatchSuspected
          ? 'TRANSCRIPT_MISMATCH_SUSPECTED'
          : 'TIMING_UNAVAILABLE',
        alignmentProvenance: `HAMTA_${hamtaResult.backendMode}`,
      };
    });
  }

  let hamtaCursor = 0;
  return shahabTokens.map((tok): PersianWordToken => {
    const targetNorm = normalizeWordForMatching(tok.displayText || tok.originalText);
    let matched: AlignedWord | null = null;

    // Sequential forward lookahead match (handles minor punctuation/insertion drift)
    for (let j = hamtaCursor; j < Math.min(hamtaResult.words.length, hamtaCursor + 6); j++) {
      if (normalizeWordForMatching(hamtaResult.words[j].originalSurface) === targetNorm) {
        matched = hamtaResult.words[j];
        hamtaCursor = j + 1;
        break;
      }
    }
    if (!matched && hamtaCursor < hamtaResult.words.length) {
      matched = hamtaResult.words[hamtaCursor];
      hamtaCursor += 1;
    }

    if (matched && matched.status === 'ALIGNED' && matched.acousticRange) {
      const timingRange = matched.sourceRange ?? matched.acousticRange;
      const hasScore = matched.rawModelScore !== null && Number.isFinite(matched.rawModelScore);
      return {
        ...tok,
        range: {
          startFlicks: timingRange.startFlicks,
          endFlicks: timingRange.endFlicks,
        },
        confidence: hasScore ? matched.rawModelScore! : tok.confidence,
        confidenceAvailable: hasScore,
        timingValid: true,
        alignmentSource: 'ForcedAlignment',
        alignmentGranularity:
          matched.granularity === 'TOKEN_LEVEL' ? 'TOKEN_LEVEL' : 'WORD_LEVEL',
        alignmentPrecision:
          hamtaResult.backendMode === 'CTC_VITERBI_LOGPROBS'
            ? 'ctc_frame_aligned'
            : 'forced_aligned',
        alignmentStatus: 'ALIGNED',
        alignmentProvenance: `HAMTA_${hamtaResult.backendMode}`,
        ...acousticDurationFieldsFromWarnings(matched.warnings),
      };
    }

    if (isGenuineAcousticWordToken(tok)) {
      return tok;
    }

    return {
      ...tok,
      timingValid: false,
      confidenceAvailable: false,
      alignmentGranularity: 'TIMING_UNAVAILABLE',
      alignmentPrecision: 'missing',
      alignmentStatus: matched?.status ?? 'UNALIGNED',
      alignmentProvenance: `HAMTA_${hamtaResult.backendMode}`,
    };
  });
}

function makeUnalignedEditedToken(
  base: Partial<PersianWordToken> & { id: string; trackId: string; speakerName: string },
  displayText: string,
  originalTextOverride?: string,
): PersianWordToken {
  const safeDisplay = displayText.trim();
  const safeOriginal = originalTextOverride ?? base.originalText ?? safeDisplay;
  return {
    ...base,
    id: base.id,
    trackId: base.trackId,
    speakerName: base.speakerName,
    originalText: safeOriginal,
    normalizedText: normalizePersianAlignmentForm(safeDisplay),
    displayText: safeDisplay,
    range: base.range ?? { startFlicks: 0, endFlicks: 0 },
    confidence: 0,
    confidenceAvailable: false,
    timingValid: false,
    alignmentSource: 'ForcedAlignment',
    alignmentGranularity: 'TIMING_UNAVAILABLE',
    alignmentPrecision: 'missing',
    alignmentStatus: 'UNALIGNED',
    alignmentProvenance: 'USER_EDITED_NEEDS_REALIGNMENT',
    rawPreserved: true,
  };
}

/**
 * Reconciles user edits across all transcript editing scenarios:
 * - Lexical/semantic replacements, numeric edits, insertions, splits, merges, and reordered tokens
 *   invalidate stale acoustic timing and mark `USER_EDITED_NEEDS_REALIGNMENT`.
 * - Deleted tokens are tracked without corrupting surviving neighbor tokens' verified acoustic timing.
 * - Strictly orthographic/punctuation/ZWNJ/Persian-char polish preserves verified acoustic timestamps cleanly.
 */
export function reconcileUserEditedTokensPreservingAcousticTiming(params: {
  readonly previousTokens: readonly PersianWordToken[];
  readonly updatedTokens: readonly PersianWordToken[];
  readonly reason?: string;
}): {
  readonly tokens: PersianWordToken[];
  readonly invalidatedTokenIds: string[];
  readonly preservedOrthographicIds: string[];
  readonly insertedTokenIds: string[];
  readonly deletedTokenIds: string[];
  readonly reorderedTokenIds: string[];
} {
  const prevById = new Map<string, PersianWordToken>();
  const prevIndexById = new Map<string, number>();
  params.previousTokens.forEach((t, idx) => {
    prevById.set(t.id, t);
    prevIndexById.set(t.id, idx);
  });

  const updatedIdSet = new Set(params.updatedTokens.map((t) => t.id));
  const deletedTokenIds = params.previousTokens
    .filter((t) => !updatedIdSet.has(t.id))
    .map((t) => t.id);

  // Detect reordered surviving tokens via longest-increasing-subsequence on previous index per track
  const reorderedIdSet = new Set<string>();
  const trackSurvivingMap = new Map<string, Array<{ readonly id: string; readonly prevIdx: number }>>();
  for (const nextTok of params.updatedTokens) {
    const prevIdx = prevIndexById.get(nextTok.id);
    if (prevIdx === undefined) continue;
    const list = trackSurvivingMap.get(nextTok.trackId) ?? [];
    list.push({ id: nextTok.id, prevIdx });
    trackSurvivingMap.set(nextTok.trackId, list);
  }

  for (const seq of trackSurvivingMap.values()) {
    const n = seq.length;
    if (n <= 1) continue;
    const dp = new Array<number>(n).fill(1);
    const parent = new Array<number>(n).fill(-1);
    let bestEnd = 0;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < i; j++) {
        if (seq[j].prevIdx < seq[i].prevIdx && dp[j] + 1 > dp[i]) {
          dp[i] = dp[j] + 1;
          parent[i] = j;
        }
      }
      if (dp[i] > dp[bestEnd]) {
        bestEnd = i;
      }
    }
    const lisIndices = new Set<number>();
    let cur = bestEnd;
    while (cur !== -1) {
      lisIndices.add(cur);
      cur = parent[cur];
    }
    for (let i = 0; i < n; i++) {
      if (!lisIndices.has(i)) {
        reorderedIdSet.add(seq[i].id);
      }
    }
  }

  const invalidatedTokenIds: string[] = [];
  const preservedOrthographicIds: string[] = [];
  const insertedTokenIds: string[] = [];
  const reorderedTokenIds: string[] = [...reorderedIdSet];

  const tokens = params.updatedTokens.map((nextTok): PersianWordToken => {
    const prevTok = prevById.get(nextTok.id);
    if (!prevTok) {
      insertedTokenIds.push(nextTok.id);
      invalidatedTokenIds.push(nextTok.id);
      return makeUnalignedEditedToken(
        nextTok,
        nextTok.displayText ?? nextTok.originalText,
        nextTok.originalText || nextTok.displayText,
      );
    }

    if (reorderedIdSet.has(nextTok.id)) {
      invalidatedTokenIds.push(nextTok.id);
      return makeUnalignedEditedToken(
        nextTok,
        nextTok.displayText ?? nextTok.originalText,
        prevTok.originalText,
      );
    }

    const prevText = prevTok.displayText ?? prevTok.originalText;
    const nextText = nextTok.displayText ?? nextTok.originalText;
    if (prevText === nextText) {
      return nextTok;
    }

    const prevNorm = normalizeWordForMatching(prevText);
    const nextNorm = normalizeWordForMatching(nextText);
    const hadValidTiming = isGenuineAcousticWordToken(prevTok);

    if (prevNorm === nextNorm && prevNorm.length > 0) {
      if (hadValidTiming) {
        preservedOrthographicIds.push(nextTok.id);
      }
      return {
        ...nextTok,
        normalizedText: normalizePersianAlignmentForm(nextText),
        originalText: prevTok.originalText,
        rawPreserved: true,
      };
    }

    invalidatedTokenIds.push(nextTok.id);
    return makeUnalignedEditedToken(nextTok, nextText, prevTok.originalText);
  });

  return {
    tokens,
    invalidatedTokenIds,
    preservedOrthographicIds,
    insertedTokenIds,
    deletedTokenIds,
    reorderedTokenIds,
  };
}

/**
 * Splits a single token into two sequential tokens (invalidating timing cleanly as `USER_EDITED_NEEDS_REALIGNMENT`).
 */
export function applyTokenSplitEdit(params: {
  readonly tokens: readonly PersianWordToken[];
  readonly tokenId: string;
  readonly splitParts?: readonly [string, string];
}): PersianWordToken[] {
  const idx = params.tokens.findIndex((t) => t.id === params.tokenId);
  if (idx < 0) return [...params.tokens];
  const target = params.tokens[idx];
  const rawText = (target.displayText ?? target.originalText ?? '').trim();

  let leftText: string;
  let rightText: string;
  if (params.splitParts && params.splitParts[0].trim() && params.splitParts[1].trim()) {
    leftText = params.splitParts[0].trim();
    rightText = params.splitParts[1].trim();
  } else {
    const spaceParts = rawText.split(/[\s\u200c]+/).filter(Boolean);
    if (spaceParts.length >= 2) {
      leftText = spaceParts[0];
      rightText = spaceParts.slice(1).join(' ');
    } else if (rawText.length >= 2) {
      const mid = Math.ceil(rawText.length / 2);
      leftText = rawText.slice(0, mid);
      rightText = rawText.slice(mid);
    } else {
      return [...params.tokens];
    }
  }

  const startFlicks = target.range?.startFlicks ?? 0;
  const endFlicks = target.range?.endFlicks ?? startFlicks;
  const tokA = makeUnalignedEditedToken(
    {
      ...target,
      id: `${target.id}_s1_${Date.now().toString(36).slice(-4)}`,
      range: { startFlicks, endFlicks: startFlicks },
    },
    leftText,
    target.originalText,
  );
  const tokB = makeUnalignedEditedToken(
    {
      ...target,
      id: `${target.id}_s2_${Date.now().toString(36).slice(-4)}`,
      range: { startFlicks: endFlicks, endFlicks },
    },
    rightText,
    target.originalText,
  );

  return [...params.tokens.slice(0, idx), tokA, tokB, ...params.tokens.slice(idx + 1)];
}

/**
 * Merges two or more selected tokens on the same track into one joined token (`USER_EDITED_NEEDS_REALIGNMENT`).
 */
export function applyTokenMergeEdit(params: {
  readonly tokens: readonly PersianWordToken[];
  readonly tokenIds: readonly string[];
  readonly useZwnjJoin?: boolean;
}): PersianWordToken[] {
  if (params.tokenIds.length < 2) return [...params.tokens];
  const idSet = new Set(params.tokenIds);
  const selectedIndices: number[] = [];
  params.tokens.forEach((t, i) => {
    if (idSet.has(t.id)) selectedIndices.push(i);
  });
  if (selectedIndices.length < 2) return [...params.tokens];

  const first = params.tokens[selectedIndices[0]];
  const sameTrackSelected = selectedIndices
    .map((i) => params.tokens[i])
    .filter((t) => t.trackId === first.trackId);
  if (sameTrackSelected.length < 2) return [...params.tokens];

  const joiner = params.useZwnjJoin ? '\u200C' : ' ';
  const mergedDisplay = sameTrackSelected
    .map((t) => (t.displayText ?? t.originalText).trim())
    .filter(Boolean)
    .join(joiner);
  const mergedOrig = sameTrackSelected
    .map((t) => t.originalText.trim())
    .filter(Boolean)
    .join(' ');
  const startFlicks = sameTrackSelected[0].range?.startFlicks ?? 0;
  const endFlicks =
    sameTrackSelected[sameTrackSelected.length - 1].range?.endFlicks ?? startFlicks;

  const mergedTok = makeUnalignedEditedToken(
    {
      ...first,
      id: `${first.id}_m_${Date.now().toString(36).slice(-4)}`,
      range: { startFlicks, endFlicks },
    },
    mergedDisplay,
    mergedOrig,
  );

  const removeSet = new Set(sameTrackSelected.map((t) => t.id));
  const out: PersianWordToken[] = [];
  let inserted = false;
  for (const tok of params.tokens) {
    if (removeSet.has(tok.id)) {
      if (!inserted) {
        out.push(mergedTok);
        inserted = true;
      }
    } else {
      out.push(tok);
    }
  }
  return out;
}

/**
 * Inserts a new user token after `afterTokenId` (or appends to `trackId` when omitted),
 * marking the inserted token `USER_EDITED_NEEDS_REALIGNMENT` without inventing word timing.
 */
export function applyTokenInsertAfterEdit(params: {
  readonly tokens: readonly PersianWordToken[];
  readonly afterTokenId?: string | null;
  readonly text: string;
  readonly trackId?: string;
  readonly speakerName?: string;
}): PersianWordToken[] {
  const cleanText = params.text.trim();
  if (!cleanText) return [...params.tokens];

  const anchorIdx = params.afterTokenId
    ? params.tokens.findIndex((t) => t.id === params.afterTokenId)
    : -1;
  const anchorTok = anchorIdx >= 0 ? params.tokens[anchorIdx] : params.tokens[params.tokens.length - 1];
  const anchorFlicks = anchorTok?.range?.endFlicks ?? anchorTok?.range?.startFlicks ?? 0;

  const newTok = makeUnalignedEditedToken(
    {
      id: `user_ins_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      trackId: params.trackId ?? anchorTok?.trackId ?? 'track-host',
      speakerName: params.speakerName ?? anchorTok?.speakerName ?? 'گوینده',
      range: { startFlicks: anchorFlicks, endFlicks: anchorFlicks },
    },
    cleanText,
    cleanText,
  );

  if (anchorIdx < 0) {
    return [...params.tokens, newTok];
  }
  return [
    ...params.tokens.slice(0, anchorIdx + 1),
    newTok,
    ...params.tokens.slice(anchorIdx + 1),
  ];
}

/**
 * Moves a token earlier or later by `delta` steps (reordering), invalidating its old timestamps cleanly.
 */
export function applyTokenReorderEdit(params: {
  readonly tokens: readonly PersianWordToken[];
  readonly tokenId: string;
  readonly targetIndex: number;
}): PersianWordToken[] {
  const fromIdx = params.tokens.findIndex((t) => t.id === params.tokenId);
  if (fromIdx < 0) return [...params.tokens];
  const clampedTarget = Math.max(0, Math.min(params.tokens.length - 1, Math.trunc(params.targetIndex)));
  if (fromIdx === clampedTarget) return [...params.tokens];

  const list = [...params.tokens];
  const [moved] = list.splice(fromIdx, 1);
  list.splice(clampedTarget, 0, moved);
  return list;
}
