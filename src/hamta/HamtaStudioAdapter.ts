/**
 * Engine 2 — HAMTA Studio & Pipeline Adapter
 *
 * Bridges canonical `AlignmentResult` outputs from `HamtaAlignmentEngine` into
 * Studio editor `PersianWordToken[]` without fabricating word-level acoustic timing,
 * fake confidence scores, or overwriting real CTC/Transducer word intervals.
 */

import type { PersianWordToken } from '../contracts/v1_2.ts';
import { normalizePersianText } from '../engine/persianText.ts';
import { MultilingualCodeSwitchAndArabicEngine } from '../ai-engine/asr/MultilingualCodeSwitchAndArabicEngine.ts';
import type {
  AlignedSegmentRecord,
  AlignedWordRecord,
  AlignmentResult,
} from './HamtaAlignmentEngine.ts';
import { FLICKS_PER_SECOND } from './HamtaAlignmentEngine.ts';

export interface BuildStudioTokensFromHamtaParams {
  readonly hamtaResult: AlignmentResult;
  readonly trackId: string;
  readonly speakerName: string;
  /**
   * When HAMTA only reached `SEGMENT_LEVEL` (`ACOUSTIC_VAD_ANCHORED_SEGMENT`),
   * emit segment-anchored cursor positions solely for UI click-to-seek navigation.
   * Those markers MUST keep `timingValid = false`, `alignmentSource = 'SegmentAnchored'`,
   * `alignmentGranularity = 'SEGMENT_LEVEL'`, `confidenceAvailable = false`.
   */
  readonly allowSegmentNavigationMarkers?: boolean;
}

export function buildStudioTokensFromHamtaResult(
  params: BuildStudioTokensFromHamtaParams,
): PersianWordToken[] {
  const {
    hamtaResult,
    trackId,
    speakerName,
    allowSegmentNavigationMarkers = true,
  } = params;

  if (hamtaResult.words.length === 0) {
    return [];
  }

  const segmentByWordId = new Map<string, AlignedSegmentRecord>();
  for (const seg of hamtaResult.segments) {
    for (const wordId of seg.wordIds) {
      segmentByWordId.set(wordId, seg);
    }
  }

  // Group word indices within each segment for honest segment navigation spacing when word-level timing is absent
  const segWordList = new Map<string, AlignedWordRecord[]>();
  for (const w of hamtaResult.words) {
    const seg = segmentByWordId.get(w.wordId);
    const key = seg?.segmentId ?? '__unassigned__';
    const list = segWordList.get(key) ?? [];
    list.push(w);
    segWordList.set(key, list);
  }

  const maxAudioFlicks = Math.max(
    1,
    Math.round(hamtaResult.audioDurationSec * FLICKS_PER_SECOND),
  );
  let monotonicCursorFlicks = 0;

  return hamtaResult.words.map((w, idx) => {
    const punctSuffix =
      w.trailingPunctuation.length > 0 ? w.trailingPunctuation.join('') : '';
    const originalWithPunct = `${w.originalSurface}${punctSuffix}`;
    const norm = normalizePersianText(originalWithPunct);
    const langClass = MultilingualCodeSwitchAndArabicEngine.classifySingleTokenLanguage(
      norm.display,
    );
    const cleanBase = norm.normalized.replace(/[،؛.؟!]/g, '');
    const prevWord = idx > 0 ? hamtaResult.words[idx - 1] : null;
    const prevClean = prevWord
      ? normalizePersianText(prevWord.originalSurface).normalized.replace(/[،؛.؟!]/g, '')
      : '';
    const isDisfluency =
      /(.)\1{2,}/.test(cleanBase) ||
      (prevClean.length >= 2 && prevClean === cleanBase);

    // 1. Genuine acoustic word/token interval from CTC Viterbi or Transducer lattice
    if (
      w.acousticRange !== null &&
      (w.granularity === 'WORD_LEVEL' || w.granularity === 'TOKEN_LEVEL') &&
      w.acousticRange.endFlicks > w.acousticRange.startFlicks
    ) {
      const startFlicks = Math.max(
        monotonicCursorFlicks,
        Math.min(maxAudioFlicks, w.acousticRange.startFlicks),
      );
      const endFlicks = Math.max(
        startFlicks + 1,
        Math.min(maxAudioFlicks, w.acousticRange.endFlicks),
      );
      monotonicCursorFlicks = endFlicks;

      const hasScore =
        typeof w.rawAcousticScore === 'number' && Number.isFinite(w.rawAcousticScore);

      return {
        id: `tok-${trackId}-${w.wordId}`,
        trackId,
        speakerName,
        originalText: norm.original,
        normalizedText: norm.normalized,
        displayText: norm.display,
        range: { startFlicks, endFlicks },
        confidence: hasScore ? Math.max(0, Math.min(1, w.rawAcousticScore!)) : 0,
        confidenceAvailable: hasScore,
        timingValid: true,
        alignmentSource: 'ForcedAlignment',
        alignmentGranularity: w.granularity,
        alignmentStatus: w.status,
        alignmentProvenance: `HAMTA:${hamtaResult.backendMode}:${hamtaResult.alignerId}`,
        alignmentPrecision:
          hamtaResult.backendMode === 'CTC_VITERBI_LOGPROBS'
            ? 'ctc_frame_aligned'
            : 'forced_aligned',
        isDisfluency,
        isStretchedVowel: /(.)\1{2,}/.test(cleanBase),
        detectedLanguage: langClass.language,
        canonicalLatinForm: langClass.canonicalLatin,
        canonicalPersianForm: langClass.canonicalPersian,
        canonicalArabicForm: langClass.canonicalArabic,
        rawPreserved: true,
      };
    }

    // 2. Segment-level anchoring ONLY (no word acoustic timing; navigation marker strictly marked invalid for word export)
    const parentSeg = segmentByWordId.get(w.wordId);
    if (
      allowSegmentNavigationMarkers &&
      hamtaResult.backendMode === 'ACOUSTIC_VAD_ANCHORED_SEGMENT' &&
      parentSeg?.acousticRange &&
      parentSeg.acousticRange.endFlicks > parentSeg.acousticRange.startFlicks
    ) {
      const segWords = segWordList.get(parentSeg.segmentId) ?? [w];
      const posInSeg = Math.max(0, segWords.indexOf(w));
      const countInSeg = Math.max(1, segWords.length);
      const segStart = Math.max(monotonicCursorFlicks, parentSeg.acousticRange.startFlicks);
      const segEnd = Math.max(segStart + 1, parentSeg.acousticRange.endFlicks);
      const span = segEnd - segStart;
      const navStart = Math.round(segStart + (posInSeg / countInSeg) * span);
      const navEnd = Math.max(
        navStart + 1,
        Math.round(segStart + ((posInSeg + 1) / countInSeg) * span),
      );
      monotonicCursorFlicks = navEnd;

      return {
        id: `tok-${trackId}-${w.wordId}`,
        trackId,
        speakerName,
        originalText: norm.original,
        normalizedText: norm.normalized,
        displayText: norm.display,
        range: { startFlicks: navStart, endFlicks: navEnd },
        confidence: 0,
        confidenceAvailable: false,
        timingValid: false,
        alignmentSource: 'SegmentAnchored',
        alignmentGranularity: 'SEGMENT_LEVEL',
        alignmentStatus: w.status,
        alignmentProvenance: 'HAMTA_SEGMENT_VAD_ONLY_NAVIGATION_MARKER',
        alignmentPrecision: 'segment_anchored',
        isDisfluency,
        isStretchedVowel: /(.)\1{2,}/.test(cleanBase),
        detectedLanguage: langClass.language,
        canonicalLatinForm: langClass.canonicalLatin,
        canonicalPersianForm: langClass.canonicalPersian,
        canonicalArabicForm: langClass.canonicalArabic,
        rawPreserved: true,
      };
    }

    // 3. Unaligned / Missing / Out-of-Audio-Range / Mismatch token: preserve transcript text honestly with timingValid = false
    return {
      id: `tok-${trackId}-${w.wordId}`,
      trackId,
      speakerName,
      originalText: norm.original,
      normalizedText: norm.normalized,
      displayText: norm.display,
      range: {
        startFlicks: monotonicCursorFlicks,
        endFlicks: monotonicCursorFlicks,
      },
      confidence: 0,
      confidenceAvailable: false,
      timingValid: false,
      alignmentSource: 'SegmentAnchored',
      alignmentGranularity: 'TIMING_UNAVAILABLE',
      alignmentStatus: w.status,
      alignmentProvenance: `HAMTA_UNALIGNED:${w.status}`,
      alignmentPrecision: 'missing',
      isDisfluency,
      isStretchedVowel: /(.)\1{2,}/.test(cleanBase),
      detectedLanguage: langClass.language,
      canonicalLatinForm: langClass.canonicalLatin,
      canonicalPersianForm: langClass.canonicalPersian,
      canonicalArabicForm: langClass.canonicalArabic,
      rawPreserved: true,
    };
  });
}

/**
 * Enriches SHAHAB ASR tokens with HAMTA alignment verification without ever
 * discarding valid ASR tokens if HAMTA has only segment-level VAD fallback.
 * When HAMTA has true word/token-level CTC or Transducer intervals aligned 1:1,
 * it refines timestamps; otherwise SHAHAB ASR timestamps & text stay preserved
 * with explicit HAMTA audit metadata.
 */
export function mergeShahabAsrTokensWithHamta(params: {
  readonly shahabTokens: readonly PersianWordToken[];
  readonly hamtaResult: AlignmentResult | null;
}): PersianWordToken[] {
  const { shahabTokens, hamtaResult } = params;
  if (!hamtaResult || shahabTokens.length === 0) {
    return [...shahabTokens];
  }

  const hasWordOrTokenTiming =
    (hamtaResult.effectiveGranularity === 'WORD_LEVEL' ||
      hamtaResult.effectiveGranularity === 'TOKEN_LEVEL') &&
    hamtaResult.words.some((w) => w.acousticRange !== null);

  if (!hasWordOrTokenTiming) {
    return shahabTokens.map((tok) => ({
      ...tok,
      alignmentProvenance:
        tok.alignmentProvenance ??
        `SHAHAB_ASR+HAMTA:${hamtaResult.backendMode}:${hamtaResult.effectiveGranularity}`,
    }));
  }

  if (hamtaResult.words.length === shahabTokens.length) {
    return shahabTokens.map((tok, i) => {
      const hw = hamtaResult.words[i];
      if (!hw?.acousticRange || hw.acousticRange.endFlicks <= hw.acousticRange.startFlicks) {
        return {
          ...tok,
          alignmentStatus: hw?.status ?? 'UNALIGNED',
          alignmentProvenance: `SHAHAB_ASR+HAMTA:${hamtaResult.backendMode}:PRESERVED_ASR`,
        };
      }
      return {
        ...tok,
        range: {
          startFlicks: hw.acousticRange.startFlicks,
          endFlicks: hw.acousticRange.endFlicks,
        },
        timingValid: true,
        alignmentSource: 'ForcedAlignment',
        alignmentGranularity: hw.granularity,
        alignmentStatus: hw.status,
        alignmentPrecision:
          hamtaResult.backendMode === 'CTC_VITERBI_LOGPROBS'
            ? 'ctc_frame_aligned'
            : 'forced_aligned',
        alignmentProvenance: `HAMTA:${hamtaResult.backendMode}:${hamtaResult.alignerId}`,
      };
    });
  }

  return shahabTokens.map((tok) => ({
    ...tok,
    alignmentProvenance: `SHAHAB_ASR+HAMTA:${hamtaResult.backendMode}:${hamtaResult.effectiveGranularity}`,
  }));
}

function lexicalAlignmentSkeleton(text: string): string {
  return normalizePersianText(text)
    .normalized.replace(/\u200c/g, '')
    .replace(/[،؛.؟!«»()[\],\s]+/g, '');
}

/**
 * Reconciles manually edited tokens without falsifying acoustic provenance:
 * - Pure orthographic / ZWNJ / punctuation normalization preserves verified timing.
 * - Substantive lexical edits keep the token text updated, mark timingValid = false,
 *   clear stale acoustic confidence, and flag `USER_EDITED_NEEDS_REALIGNMENT` so
 *   exports and UI prompt cleanly for re-alignment.
 */
export function reconcileUserEditedTokensPreservingAcousticTiming(params: {
  readonly previousTokens: readonly PersianWordToken[];
  readonly updatedTokens: readonly PersianWordToken[];
  readonly reason?: string;
}): {
  readonly tokens: PersianWordToken[];
  readonly invalidatedTokenIds: string[];
  readonly preservedOrthographicIds: string[];
} {
  const prevById = new Map(params.previousTokens.map((t) => [t.id, t]));
  const invalidatedTokenIds: string[] = [];
  const preservedOrthographicIds: string[] = [];
  const reason = params.reason ?? 'USER_EDITED_NEEDS_REALIGNMENT';

  const tokens = params.updatedTokens.map((tok) => {
    const prev = prevById.get(tok.id);
    if (!prev || prev.displayText === tok.displayText) {
      return tok;
    }

    const norm = normalizePersianText(tok.displayText);
    const prevSkeleton = lexicalAlignmentSkeleton(prev.displayText);
    const nextSkeleton = lexicalAlignmentSkeleton(tok.displayText);

    if (prevSkeleton === nextSkeleton) {
      preservedOrthographicIds.push(tok.id);
      return {
        ...tok,
        originalText: prev.originalText,
        normalizedText: norm.normalized,
        displayText: norm.display,
        alignmentProvenance: prev.alignmentProvenance
          ? prev.alignmentProvenance.includes('ORTHOGRAPHIC_EDIT')
            ? prev.alignmentProvenance
            : `${prev.alignmentProvenance}|ORTHOGRAPHIC_EDIT`
          : 'ORTHOGRAPHIC_EDIT',
      };
    }

    invalidatedTokenIds.push(tok.id);
    return {
      ...tok,
      originalText: prev.originalText,
      normalizedText: norm.normalized,
      displayText: norm.display,
      timingValid: false,
      alignmentSource: 'Estimated' as const,
      alignmentGranularity: 'TIMING_UNAVAILABLE' as const,
      alignmentStatus: 'UNALIGNED' as const,
      alignmentPrecision: 'missing' as const,
      alignmentProvenance: reason,
      confidence: 0,
      confidenceAvailable: false,
    };
  });

  return {
    tokens,
    invalidatedTokenIds,
    preservedOrthographicIds,
  };
}

