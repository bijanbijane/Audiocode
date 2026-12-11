/**
 * HAMTA Evaluation Harness — Auditable, Anti-Leakage Benchmark & Gold TextGrid Verifier
 *
 * Implements Praat TextGrid parsing, strict gold annotation validation (rejecting non-finite,
 * inverted, overlapping, out-of-range, and draft-sentinel annotations), tolerance-based
 * Boundary Precision / Recall / F1 (20ms, 25ms, 50ms, 100ms, 150ms), Onset/Offset MAE,
 * Median/P90/P95/Max/StdDev, IoU, failure-mode classification, and strategy comparison.
 *
 * Never fabricates human gold corpus metrics: returns `NOT_MEASURED_NO_GOLD_CORPUS_ON_DISK`
 * whenever verified human annotations are absent.
 */

import {
  type AcousticSpeechRegion,
  type AlignmentEvaluationMetrics,
  type AlignmentReferenceWord,
  type AlignmentRequestInput,
  type AlignmentResult,
  evaluateAlignmentAgainstReference,
  HamtaAlignmentEngine,
  normalizeWordForMatching,
  preparePersianTextForAlignment,
} from './HamtaAlignmentEngine';

export const BENCHMARK_TOLERANCES_MS = [10, 20, 25, 50, 100, 150] as const;

const SILENCE_LABEL_RE = /^(?:|<sil>|sil|sp|spn|nsn|<eps>|<pau>|\[sil\])$/i;
const DRAFT_SENTINEL_RE = /^(?:__draft__|todo|tbd|placeholder|unverified|xxx)$/i;

export interface ParsedTextGridTier {
  readonly tierName: string;
  readonly xmin: number;
  readonly xmax: number;
  readonly intervals: readonly {
    readonly xmin: number;
    readonly xmax: number;
    readonly text: string;
  }[];
}

export interface ParsedTextGridDocument {
  readonly xmin: number;
  readonly xmax: number;
  readonly tiers: readonly ParsedTextGridTier[];
}

export interface GoldAnnotationValidationReport {
  readonly valid: boolean;
  readonly wordCount: number;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

export interface TolerancePrecisionRecallF1 {
  readonly toleranceMs: number;
  readonly hits: number;
  readonly refBoundaryCount: number;
  readonly hypBoundaryCount: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}

export type AlignmentFailureCategory =
  | 'NONE'
  | 'SILENCE_NO_SPEECH'
  | 'TRANSCRIPT_MISMATCH'
  | 'SEGMENT_ONLY_NO_CTC'
  | 'NUMERIC_AMBIGUOUS'
  | 'OOV_OR_UNALIGNED_WORDS'
  | 'BOUNDARY_DRIFT_HIGH'
  | 'STRUCTURAL_INVARIANT_ERROR';

export type LinguisticErrorTag =
  | 'SHORT_WORD'
  | 'LONG_WORD'
  | 'FAST_WORD'
  | 'SLOW_WORD'
  | 'INTERNAL_PAUSE_ADJACENT'
  | 'CONTINUOUS_SPEECH'
  | 'NUMERIC_TOKEN'
  | 'ZWNJ_COMPOUND'
  | 'OOV_OR_UNALIGNED';

export interface MatchedWordErrorDetail {
  readonly word: string;
  readonly normalizedWord: string;
  readonly refStartSec: number;
  readonly refEndSec: number;
  readonly hypStartSec: number;
  readonly hypEndSec: number;
  readonly onsetErrorMs: number;
  readonly offsetErrorMs: number;
  readonly boundaryMaeMs: number;
  readonly durationErrorMs: number;
  readonly iou: number;
  readonly tags: readonly LinguisticErrorTag[];
}

export interface BoundaryDistributionBucket {
  readonly label: '0-20ms' | '20-50ms' | '50-100ms' | '100-150ms' | '>150ms';
  readonly minMs: number;
  readonly maxMs: number | null;
  readonly count: number;
}

export interface HumanAnnotationOverlapPair {
  readonly prevIndex: number;
  readonly nextIndex: number;
  readonly prevWord: string;
  readonly nextWord: string;
  readonly overlapMs: number;
}

export interface HumanAnnotationPauseGap {
  readonly afterWordIndex: number | null;
  readonly startSec: number;
  readonly endSec: number;
  readonly durationMs: number;
}

export interface HumanAnnotationAuditReport {
  readonly validBoundaries: boolean;
  readonly readyForGoldApproval: boolean;
  readonly completenessRatio: number;
  readonly annotatedWordCount: number;
  readonly transcriptAlignableWordCount: number;
  readonly missingWords: readonly string[];
  readonly extraWords: readonly string[];
  readonly overlaps: readonly HumanAnnotationOverlapPair[];
  readonly outOfBoundsIndices: readonly number[];
  readonly arabicVariantWarnings: readonly string[];
  readonly punctuationTokensInAnnotation: readonly string[];
  readonly numericTokensRequiringExpansion: readonly string[];
  readonly pauseGaps: readonly HumanAnnotationPauseGap[];
  readonly uncoveredSpeechRegionsCount: number;
  readonly boundaryValidation: GoldAnnotationValidationReport;
}

export interface AmbiguousWordReportItem {
  readonly word: string;
  readonly startSec: number | null;
  readonly endSec: number | null;
  readonly origin: 'HUMAN_GOLD_FLAGGED' | 'ENGINE_NUMERIC_UNEXPANDED';
  readonly note?: string;
}

export interface MismatchedWordDetail {
  readonly expectedWord: string | null;
  readonly actualWord: string;
  readonly reason: 'UNMATCHED_HYPOTHESIS_WORD' | 'SUBSTITUTED_WORD' | 'UNALIGNED_WORD_LEVEL';
}

export interface SegmentAnchorEvaluation {
  readonly vadSegmentCount: number;
  readonly referenceSpanSec: { readonly startSec: number; readonly endSec: number } | null;
  readonly firstSegmentOnsetErrorMs: number | null;
  readonly lastSegmentOffsetErrorMs: number | null;
  readonly speechSpanCoverageRatio: number | null;
}

export interface ComprehensiveAlignmentEvalReport {
  readonly datasetLabel: string;
  readonly evaluationSource: AlignmentEvaluationMetrics['evaluationSource'];
  readonly goldVerified: boolean;
  readonly metrics: AlignmentEvaluationMetrics;
  readonly meanWordIou: number | null;
  readonly missingWordRate: number;
  readonly omittedWords: readonly string[];
  readonly insertedWords: readonly string[];
  readonly mismatchedWords: readonly MismatchedWordDetail[];
  readonly ambiguousWords: readonly AmbiguousWordReportItem[];
  readonly segmentAnchorEval: SegmentAnchorEvaluation | null;
  readonly toleranceBreakdown: readonly TolerancePrecisionRecallF1[];
  readonly failureCategories: readonly AlignmentFailureCategory[];
  readonly repeatedPairsRef: number;
  readonly repeatedPairsPreserved: number;
  readonly matchedWordErrors: readonly MatchedWordErrorDetail[];
  readonly boundaryDistribution: readonly BoundaryDistributionBucket[];
}

export interface StrategyComparisonEntry {
  readonly strategyId: string;
  readonly backendMode: AlignmentResult['backendMode'];
  readonly effectiveGranularity: AlignmentResult['effectiveGranularity'];
  readonly report: ComprehensiveAlignmentEvalReport;
  readonly latencyMs: number;
}

export interface GoldCorpusHonestStatus {
  readonly status: 'NOT_MEASURED_NO_GOLD_CORPUS_ON_DISK' | 'GOLD_CORPUS_PRESENT';
  readonly itemCount: number;
  readonly message: string;
}

function unescapePraatQuotes(raw: string): string {
  return raw.replace(/""/g, '"');
}

/**
 * Parses standard Praat long/short `ooTextFile` TextGrid files into structured IntervalTiers,
 * preserving UTF-8 Persian characters and ZWNJ (`\u200c`).
 */
export function parsePraatTextGrid(rawContent: string): ParsedTextGridDocument {
  if (typeof rawContent !== 'string' || !rawContent.trim()) {
    throw new Error('HAMTA_TEXTGRID_EMPTY');
  }

  const normalized = rawContent.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');

  let docXmin = 0;
  let docXmax = 0;
  const tiers: ParsedTextGridTier[] = [];

  const xminDocMatch = /^\s*xmin\s*=\s*([-+]?\d+(?:\.\d+)?)/m.exec(normalized);
  const xmaxDocMatch = /^\s*xmax\s*=\s*([-+]?\d+(?:\.\d+)?)/m.exec(normalized);
  if (xminDocMatch) docXmin = Number(xminDocMatch[1]);
  if (xmaxDocMatch) docXmax = Number(xmaxDocMatch[1]);

  let currentTierName: string | null = null;
  let currentTierClass = '';
  let currentTierXmin = docXmin;
  let currentTierXmax = docXmax;
  let currentIntervals: { xmin: number; xmax: number; text: string }[] = [];

  let pendingStart: number | null = null;
  let pendingEnd: number | null = null;

  const flushTier = () => {
    if (currentTierName !== null && (!currentTierClass || currentTierClass === 'IntervalTier')) {
      tiers.push({
        tierName: currentTierName,
        xmin: currentTierXmin,
        xmax: currentTierXmax,
        intervals: currentIntervals,
      });
    }
    currentTierName = null;
    currentTierClass = '';
    currentIntervals = [];
    pendingStart = null;
    pendingEnd = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (/^item\s*\[\d+\]:/i.test(line)) {
      flushTier();
      currentTierName = `tier_${tiers.length + 1}`;
      continue;
    }

    const classMatch = /^class\s*=\s*"((?:[^"]|"")*)"/i.exec(line);
    if (classMatch) {
      currentTierClass = unescapePraatQuotes(classMatch[1]);
      continue;
    }

    const nameMatch = /^name\s*=\s*"((?:[^"]|"")*)"/i.exec(line);
    if (nameMatch) {
      currentTierName = unescapePraatQuotes(nameMatch[1]);
      continue;
    }

    if (currentTierName !== null && currentIntervals.length === 0 && pendingStart === null) {
      const tMinMatch = /^xmin\s*=\s*([-+]?\d+(?:\.\d+)?)/.exec(line);
      if (tMinMatch && !/^intervals\s*\[/i.test(lines[Math.max(0, i - 1)]?.trim() ?? '')) {
        currentTierXmin = Number(tMinMatch[1]);
        continue;
      }
      const tMaxMatch = /^xmax\s*=\s*([-+]?\d+(?:\.\d+)?)/.exec(line);
      if (tMaxMatch && !/^intervals\s*\[/i.test(lines[Math.max(0, i - 2)]?.trim() ?? '')) {
        currentTierXmax = Number(tMaxMatch[1]);
        continue;
      }
    }

    const invXminMatch = /^xmin\s*=\s*([-+]?\d+(?:\.\d+)?)/.exec(line);
    if (invXminMatch && currentTierName !== null) {
      pendingStart = Number(invXminMatch[1]);
      continue;
    }
    const invXmaxMatch = /^xmax\s*=\s*([-+]?\d+(?:\.\d+)?)/.exec(line);
    if (invXmaxMatch && currentTierName !== null) {
      pendingEnd = Number(invXmaxMatch[1]);
      continue;
    }
    const textMatch = /^text\s*=\s*"((?:[^"]|"")*)"/.exec(line);
    if (textMatch && currentTierName !== null && pendingStart !== null && pendingEnd !== null) {
      currentIntervals.push({
        xmin: pendingStart,
        xmax: pendingEnd,
        text: unescapePraatQuotes(textMatch[1]),
      });
      pendingStart = null;
      pendingEnd = null;
    }
  }
  flushTier();

  if (tiers.length === 0) {
    throw new Error('HAMTA_TEXTGRID_NO_INTERVAL_TIERS');
  }

  return {
    xmin: docXmin,
    xmax: docXmax,
    tiers,
  };
}

export function extractWordsFromTextGrid(
  doc: ParsedTextGridDocument,
  preferredTierNames: readonly string[] = ['words', 'word', 'واژه', 'کلمات'],
): AlignmentReferenceWord[] {
  const lowerPrefs = preferredTierNames.map((n) => n.toLowerCase());
  const tier =
    doc.tiers.find((t) => lowerPrefs.includes(t.tierName.toLowerCase())) ?? doc.tiers[0];
  if (!tier) return [];

  const out: AlignmentReferenceWord[] = [];
  for (const inv of tier.intervals) {
    const label = inv.text.trim();
    if (!label || SILENCE_LABEL_RE.test(label)) continue;
    out.push({
      word: label,
      startSec: inv.xmin,
      endSec: inv.xmax,
    });
  }
  return out;
}

/**
 * Validates gold human word boundary annotations before any benchmark score is accepted.
 */
export function validateGoldWordAnnotations(
  words: readonly AlignmentReferenceWord[],
  audioDurationSec?: number,
): GoldAnnotationValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (words.length === 0) {
    errors.push('GOLD_EMPTY_ANNOTATIONS: No non-silence word intervals present.');
    return { valid: false, wordCount: 0, errors, warnings };
  }

  let prevStart = -Infinity;
  let prevEnd = -Infinity;
  const durLimit =
    typeof audioDurationSec === 'number' && Number.isFinite(audioDurationSec) && audioDurationSec > 0
      ? audioDurationSec + 0.05
      : Infinity;

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const clean = w.word.trim();
    if (!clean) {
      errors.push(`GOLD_EMPTY_LABEL: word[${i}] has empty text.`);
    } else if (DRAFT_SENTINEL_RE.test(clean)) {
      errors.push(`GOLD_DRAFT_SENTINEL: word[${i}] contains unverified marker "${clean}".`);
    }

    if (!Number.isFinite(w.startSec) || !Number.isFinite(w.endSec)) {
      errors.push(`GOLD_NON_FINITE_TIME: word[${i}] ("${clean}") has NaN/Infinity bounds.`);
      continue;
    }
    if (w.startSec < -1e-6) {
      errors.push(`GOLD_NEGATIVE_START: word[${i}] starts at ${w.startSec}s.`);
    }
    if (w.endSec <= w.startSec) {
      errors.push(
        `GOLD_INVERTED_OR_ZERO_SPAN: word[${i}] ("${clean}") [${w.startSec}, ${w.endSec}].`,
      );
    }
    if (w.endSec > durLimit) {
      errors.push(
        `GOLD_OUT_OF_AUDIO_RANGE: word[${i}] ends at ${w.endSec}s > audio ${audioDurationSec}s.`,
      );
    }
    if (w.startSec < prevStart - 1e-6) {
      errors.push(`GOLD_NON_MONOTONIC: word[${i}] (${w.startSec}s) < prevStart (${prevStart}s).`);
    } else if (w.startSec < prevEnd - 1e-4) {
      errors.push(`GOLD_OVERLAPPING_WORDS: word[${i}] (${w.startSec}s) < prevEnd (${prevEnd}s).`);
    }

    if (w.endSec - w.startSec < 0.01) {
      warnings.push(`Short gold interval (<10ms) at word[${i}] ("${clean}").`);
    }

    prevStart = w.startSec;
    prevEnd = w.endSec;
  }

  return {
    valid: errors.length === 0,
    wordCount: words.length,
    errors,
    warnings,
  };
}

const ARABIC_VARIANT_CHAR_RE = /[\u064A\u0649\u0643\u06C0\u0629\u0640]/;
const PURE_PUNCTUATION_WORD_RE = /^[.,!?;:،؛؟«»()\[\]{}"'…—–\-/]+$/;

/**
 * Performs the complete 12-point human annotation audit prior to Gold approval:
 * bounds, chronological monotonicity, overlap, out-of-bounds, missing/extra words
 * vs transcript, Persian/Arabic character variants, punctuation, numeric tokens,
 * silence/pauses, and overall completeness.
 */
export function auditHumanAnnotationAgainstTranscript(params: {
  readonly words: readonly AlignmentReferenceWord[];
  readonly transcriptText: string;
  readonly audioDurationSec?: number;
  readonly speechRegions?: readonly AcousticSpeechRegion[];
}): HumanAnnotationAuditReport {
  const { words, transcriptText, audioDurationSec, speechRegions } = params;
  const boundaryValidation = validateGoldWordAnnotations(words, audioDurationSec);
  const prep = preparePersianTextForAlignment(transcriptText ?? '');

  const overlaps: HumanAnnotationOverlapPair[] = [];
  const outOfBoundsIndices: number[] = [];
  const arabicVariantWarnings: string[] = [];
  const punctuationTokensInAnnotation: string[] = [];
  const numericTokensRequiringExpansion: string[] = [];
  const pauseGaps: HumanAnnotationPauseGap[] = [];

  const durLimit =
    typeof audioDurationSec === 'number' && Number.isFinite(audioDurationSec) && audioDurationSec > 0
      ? audioDurationSec + 0.05
      : Infinity;

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const clean = w.word.trim();
    if (clean && PURE_PUNCTUATION_WORD_RE.test(clean)) {
      punctuationTokensInAnnotation.push(clean);
    }
    if (clean && ARABIC_VARIANT_CHAR_RE.test(clean)) {
      arabicVariantWarnings.push(`Word[${i}] "${clean}" contains Arabic variant characters (ي/ك/ة/ۀ/ـ).`);
    }
    if (clean && /^[\d۰-۹٠-٩]+(?:[./٫٬,][\d۰-۹٠-٩]+)*$/.test(clean)) {
      numericTokensRequiringExpansion.push(clean);
    }
    if (Number.isFinite(w.endSec) && w.endSec > durLimit) {
      outOfBoundsIndices.push(i);
    }
    if (i > 0) {
      const prev = words[i - 1];
      if (Number.isFinite(prev.endSec) && Number.isFinite(w.startSec)) {
        if (w.startSec < prev.endSec - 1e-4) {
          overlaps.push({
            prevIndex: i - 1,
            nextIndex: i,
            prevWord: prev.word,
            nextWord: w.word,
            overlapMs: Number(((prev.endSec - w.startSec) * 1000).toFixed(2)),
          });
        } else if (w.startSec - prev.endSec >= 0.08) {
          pauseGaps.push({
            afterWordIndex: i - 1,
            startSec: prev.endSec,
            endSec: w.startSec,
            durationMs: Number(((w.startSec - prev.endSec) * 1000).toFixed(1)),
          });
        }
      }
    }
  }

  // Missing / extra comparison using monotonic multiset matching on normalized tokens
  const transcriptNorms = prep.alignableTokens.map((t) => ({
    surface: t.originalSurface,
    norm: normalizeWordForMatching(t.originalSurface),
  }));
  const annNorms = words.map((w) => ({
    surface: w.word,
    norm: normalizeWordForMatching(w.word),
  }));

  const usedAnn = new Set<number>();
  const missingWords: string[] = [];
  let annCursor = 0;
  for (const t of transcriptNorms) {
    if (!t.norm) continue;
    let foundIdx = -1;
    for (let j = annCursor; j < annNorms.length; j++) {
      if (!usedAnn.has(j) && annNorms[j].norm === t.norm) {
        foundIdx = j;
        break;
      }
    }
    if (foundIdx < 0) {
      for (let j = 0; j < annNorms.length; j++) {
        if (!usedAnn.has(j) && annNorms[j].norm === t.norm) {
          foundIdx = j;
          break;
        }
      }
    }
    if (foundIdx >= 0) {
      usedAnn.add(foundIdx);
      annCursor = Math.max(annCursor, foundIdx + 1);
    } else {
      missingWords.push(t.surface);
    }
  }

  const extraWords: string[] = [];
  for (let j = 0; j < annNorms.length; j++) {
    if (!usedAnn.has(j) && annNorms[j].norm) {
      extraWords.push(annNorms[j].surface);
    }
  }

  let uncoveredSpeechRegionsCount = 0;
  if (speechRegions && speechRegions.length > 0) {
    for (const reg of speechRegions) {
      const covered = words.some(
        (w) => w.endSec > reg.startSec + 0.02 && w.startSec < reg.endSec - 0.02,
      );
      if (!covered) uncoveredSpeechRegionsCount += 1;
    }
  }

  const totalRef = Math.max(1, transcriptNorms.filter((t) => t.norm.length > 0).length);
  const matchedCount = transcriptNorms.filter((t) => t.norm.length > 0).length - missingWords.length;
  const completenessRatio =
    transcriptNorms.length === 0
      ? words.length > 0
        ? 1
        : 0
      : Number((Math.max(0, matchedCount) / totalRef).toFixed(4));

  const validBoundaries = boundaryValidation.valid && overlaps.length === 0 && outOfBoundsIndices.length === 0;
  const readyForGoldApproval =
    validBoundaries &&
    missingWords.length === 0 &&
    extraWords.length === 0 &&
    punctuationTokensInAnnotation.length === 0 &&
    uncoveredSpeechRegionsCount === 0;

  return {
    validBoundaries,
    readyForGoldApproval,
    completenessRatio,
    annotatedWordCount: words.length,
    transcriptAlignableWordCount: prep.alignableTokens.length,
    missingWords,
    extraWords,
    overlaps,
    outOfBoundsIndices,
    arabicVariantWarnings,
    punctuationTokensInAnnotation,
    numericTokensRequiringExpansion,
    pauseGaps,
    uncoveredSpeechRegionsCount,
    boundaryValidation,
  };
}

function dedupBoundaries(
  items: readonly { readonly startSec: number; readonly endSec: number }[],
): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const item of items) {
    const kStart = Math.round(item.startSec * 1_000_000);
    const kEnd = Math.round(item.endSec * 1_000_000);
    if (!seen.has(kStart)) {
      seen.add(kStart);
      out.push(item.startSec);
    }
    if (!seen.has(kEnd)) {
      seen.add(kEnd);
      out.push(item.endSec);
    }
  }
  return out.sort((a, b) => a - b);
}

/**
 * Computes full HAMTA evaluation report (Metrics + Tolerance F1 + IoU + Failure Modes).
 */
export function evaluateHamtaComprehensive(params: {
  readonly result: AlignmentResult;
  readonly referenceWords: readonly AlignmentReferenceWord[];
  readonly datasetLabel: string;
  readonly evaluationSource: AlignmentEvaluationMetrics['evaluationSource'];
  readonly tolerancesMs?: readonly number[];
}): ComprehensiveAlignmentEvalReport {
  const { result, referenceWords, datasetLabel, evaluationSource } = params;
  const tolerances = params.tolerancesMs ?? BENCHMARK_TOLERANCES_MS;

  const baseMetrics = evaluateAlignmentAgainstReference(
    result,
    referenceWords,
    datasetLabel,
    evaluationSource,
  );

  const alignedHyp = result.words.filter((w) => w.status === 'ALIGNED' && w.acousticRange !== null);
  const hypIntervals = alignedHyp.map((w) => ({
    startSec: w.acousticRange!.startSec,
    endSec: w.acousticRange!.endSec,
    word: w.originalSurface,
  }));

  // Sequential matching for IoU, per-word boundary details & repeated word preservation
  let refIdxCursor = 0;
  const matchedPairIndices: [number, number][] = [];
  const matchedWordErrors: MatchedWordErrorDetail[] = [];
  const ious: number[] = [];

  for (let hIdx = 0; hIdx < hypIntervals.length; hIdx++) {
    const hypNorm = normalizeWordForMatching(hypIntervals[hIdx].word);
    const alignedHypObj = alignedHyp[hIdx];
    for (let rIdx = refIdxCursor; rIdx < referenceWords.length; rIdx++) {
      if (normalizeWordForMatching(referenceWords[rIdx].word) === hypNorm) {
        const rw = referenceWords[rIdx];
        const hw = hypIntervals[hIdx];
        const inter = Math.max(0, Math.min(rw.endSec, hw.endSec) - Math.max(rw.startSec, hw.startSec));
        const union = Math.max(rw.endSec, hw.endSec) - Math.min(rw.startSec, hw.startSec);
        const iou = union > 0 ? Number((inter / union).toFixed(4)) : 0;
        ious.push(iou);
        matchedPairIndices.push([rIdx, hIdx]);

        const onsetErrMs = Number((Math.abs(hw.startSec - rw.startSec) * 1000).toFixed(3));
        const offsetErrMs = Number((Math.abs(hw.endSec - rw.endSec) * 1000).toFixed(3));
        const boundMaeMs = Number(((onsetErrMs + offsetErrMs) / 2).toFixed(3));
        const refDurMs = (rw.endSec - rw.startSec) * 1000;
        const hypDurMs = (hw.endSec - hw.startSec) * 1000;
        const durErrMs = Number(Math.abs(hypDurMs - refDurMs).toFixed(3));

        const tags: LinguisticErrorTag[] = [];
        if (hypNorm.length <= 3) tags.push('SHORT_WORD');
        if (hypNorm.length >= 7) tags.push('LONG_WORD');
        if (refDurMs > 0 && refDurMs < 220) tags.push('FAST_WORD');
        if (refDurMs > 650) tags.push('SLOW_WORD');
        if (rw.word.includes('\u200C') || alignedHypObj?.tokenKind === 'PERSIAN_COMPOUND_ZWNJ') {
          tags.push('ZWNJ_COMPOUND');
        }
        if (
          alignedHypObj?.tokenKind === 'NUMERIC_LITERAL' ||
          /[\d۰-۹٠-٩]/.test(rw.word)
        ) {
          tags.push('NUMERIC_TOKEN');
        }
        if ((alignedHypObj?.oovCharacters?.length ?? 0) > 0) {
          tags.push('OOV_OR_UNALIGNED');
        }
        const prevRef = rIdx > 0 ? referenceWords[rIdx - 1] : null;
        const nextRef = rIdx + 1 < referenceWords.length ? referenceWords[rIdx + 1] : null;
        const prevGapMs = prevRef ? (rw.startSec - prevRef.endSec) * 1000 : Infinity;
        const nextGapMs = nextRef ? (nextRef.startSec - rw.endSec) * 1000 : Infinity;
        if ((prevRef && prevGapMs >= 150) || (nextRef && nextGapMs >= 150)) {
          tags.push('INTERNAL_PAUSE_ADJACENT');
        }
        if ((prevRef && prevGapMs <= 25) || (nextRef && nextGapMs <= 25)) {
          tags.push('CONTINUOUS_SPEECH');
        }

        matchedWordErrors.push({
          word: rw.word,
          normalizedWord: hypNorm,
          refStartSec: rw.startSec,
          refEndSec: rw.endSec,
          hypStartSec: hw.startSec,
          hypEndSec: hw.endSec,
          onsetErrorMs: onsetErrMs,
          offsetErrorMs: offsetErrMs,
          boundaryMaeMs: boundMaeMs,
          durationErrorMs: durErrMs,
          iou,
          tags,
        });

        refIdxCursor = rIdx + 1;
        break;
      }
    }
  }

  let repeatedPairsRef = 0;
  let repeatedPairsPreserved = 0;
  const matchedMap = new Map<number, number>(matchedPairIndices);
  for (let i = 1; i < referenceWords.length; i++) {
    const a = normalizeWordForMatching(referenceWords[i - 1].word);
    const b = normalizeWordForMatching(referenceWords[i].word);
    if (a && a === b) {
      repeatedPairsRef += 1;
      const hPrev = matchedMap.get(i - 1);
      const hCur = matchedMap.get(i);
      if (hPrev !== undefined && hCur !== undefined && hCur !== hPrev) {
        repeatedPairsPreserved += 1;
      }
    }
  }

  // Strict 1-to-1 greedy boundary matching across deduplicated boundaries
  const refBounds = dedupBoundaries(referenceWords);
  const hypBounds = dedupBoundaries(hypIntervals);
  const boundaryPairs: { distMs: number; rIdx: number; hIdx: number }[] = [];
  for (let r = 0; r < refBounds.length; r++) {
    for (let h = 0; h < hypBounds.length; h++) {
      boundaryPairs.push({
        distMs: Math.abs(refBounds[r] - hypBounds[h]) * 1000,
        rIdx: r,
        hIdx: h,
      });
    }
  }
  boundaryPairs.sort((a, b) => a.distMs - b.distMs);

  const usedR = new Set<number>();
  const usedH = new Set<number>();
  const greedyMatchedDistsMs: number[] = [];
  for (const pair of boundaryPairs) {
    if (usedR.has(pair.rIdx) || usedH.has(pair.hIdx)) continue;
    usedR.add(pair.rIdx);
    usedH.add(pair.hIdx);
    greedyMatchedDistsMs.push(pair.distMs);
  }

  const allBoundaryErrs = matchedWordErrors.flatMap((m) => [m.onsetErrorMs, m.offsetErrorMs]);
  const boundaryDistribution: BoundaryDistributionBucket[] = [
    { label: '0-20ms', minMs: 0, maxMs: 20, count: allBoundaryErrs.filter((v) => v <= 20).length },
    { label: '20-50ms', minMs: 20, maxMs: 50, count: allBoundaryErrs.filter((v) => v > 20 && v <= 50).length },
    { label: '50-100ms', minMs: 50, maxMs: 100, count: allBoundaryErrs.filter((v) => v > 50 && v <= 100).length },
    { label: '100-150ms', minMs: 100, maxMs: 150, count: allBoundaryErrs.filter((v) => v > 100 && v <= 150).length },
    { label: '>150ms', minMs: 150, maxMs: null, count: allBoundaryErrs.filter((v) => v > 150).length },
  ];

  const toleranceBreakdown: TolerancePrecisionRecallF1[] = tolerances.map((tol) => {
    const hits = greedyMatchedDistsMs.filter((d) => d <= tol + 1e-6).length;
    const prec = hypBounds.length > 0 ? hits / hypBounds.length : 0;
    const rec = refBounds.length > 0 ? hits / refBounds.length : 0;
    const f1 = prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : 0;
    return {
      toleranceMs: tol,
      hits,
      refBoundaryCount: refBounds.length,
      hypBoundaryCount: hypBounds.length,
      precision: Number(prec.toFixed(4)),
      recall: Number(rec.toFixed(4)),
      f1: Number(f1.toFixed(4)),
    };
  });

  // Failure classification
  const failures: AlignmentFailureCategory[] = [];
  if (!result.invariantCheck.passed || baseMetrics.overlapCount > 0 || baseMetrics.outOfOrderCount > 0) {
    failures.push('STRUCTURAL_INVARIANT_ERROR');
  }
  if (result.backendMode === 'TIMING_UNAVAILABLE_NO_ACOUSTIC_EVIDENCE') {
    failures.push('SILENCE_NO_SPEECH');
  } else if (result.mismatchSuspected) {
    failures.push('TRANSCRIPT_MISMATCH');
  }
  if (result.effectiveGranularity === 'SEGMENT_LEVEL') {
    failures.push('SEGMENT_ONLY_NO_CTC');
  }
  if (result.coverage.ambiguousWordCount > 0) {
    failures.push('NUMERIC_AMBIGUOUS');
  }
  if (
    result.effectiveGranularity === 'WORD_LEVEL' &&
    result.coverage.unalignedWordCount > result.coverage.ambiguousWordCount
  ) {
    failures.push('OOV_OR_UNALIGNED_WORDS');
  }
  if (baseMetrics.boundaryMaeMs !== null && baseMetrics.boundaryMaeMs > 100) {
    failures.push('BOUNDARY_DRIFT_HIGH');
  }
  if (failures.length === 0) failures.push('NONE');

  const matchedRefIndices = new Set(matchedPairIndices.map(([r]) => r));
  const matchedHypIndices = new Set(matchedPairIndices.map(([, h]) => h));

  const omittedWords: string[] = [];
  for (let r = 0; r < referenceWords.length; r++) {
    if (!matchedRefIndices.has(r)) {
      omittedWords.push(referenceWords[r].word);
    }
  }

  const insertedWords: string[] = [];
  const mismatchedWords: MismatchedWordDetail[] = [];
  for (let h = 0; h < hypIntervals.length; h++) {
    if (!matchedHypIndices.has(h)) {
      const actualWord = hypIntervals[h].word;
      insertedWords.push(actualWord);
      mismatchedWords.push({
        expectedWord: omittedWords[mismatchedWords.length] ?? null,
        actualWord,
        reason: omittedWords.length > mismatchedWords.length ? 'SUBSTITUTED_WORD' : 'UNMATCHED_HYPOTHESIS_WORD',
      });
    }
  }
  if (result.effectiveGranularity === 'WORD_LEVEL' || result.effectiveGranularity === 'TOKEN_LEVEL') {
    for (const w of result.words) {
      if (w.status === 'UNALIGNED' || w.status === 'TRANSCRIPT_MISMATCH_SUSPECTED') {
        mismatchedWords.push({
          expectedWord: w.originalSurface,
          actualWord: w.originalSurface,
          reason: 'UNALIGNED_WORD_LEVEL',
        });
      }
    }
  }

  const ambiguousWords: AmbiguousWordReportItem[] = [];
  for (const rw of referenceWords) {
    if (rw.ambiguous) {
      ambiguousWords.push({
        word: rw.word,
        startSec: rw.startSec,
        endSec: rw.endSec,
        origin: 'HUMAN_GOLD_FLAGGED',
        note: rw.ambiguityNote,
      });
    }
  }
  for (const w of result.words) {
    if (w.status === 'AMBIGUOUS') {
      ambiguousWords.push({
        word: w.originalSurface,
        startSec: w.acousticRange?.startSec ?? null,
        endSec: w.acousticRange?.endSec ?? null,
        origin: 'ENGINE_NUMERIC_UNEXPANDED',
        note: w.timingReliabilityReason,
      });
    }
  }

  // Separate utterance segment-level anchor evaluation against Gold speech span (never mixed into word MAE)
  const timedSegments = result.segments.filter((s) => s.acousticRange !== null);
  let segmentAnchorEval: SegmentAnchorEvaluation | null = null;
  if (referenceWords.length > 0) {
    const refSpanStart = Math.min(...referenceWords.map((rw) => rw.startSec));
    const refSpanEnd = Math.max(...referenceWords.map((rw) => rw.endSec));
    const refTotalWordDur = referenceWords.reduce(
      (sum, rw) => sum + Math.max(0, rw.endSec - rw.startSec),
      0,
    );
    let coveredWordDur = 0;
    if (timedSegments.length > 0 && refTotalWordDur > 0) {
      for (const rw of referenceWords) {
        for (const seg of timedSegments) {
          const ov = Math.max(
            0,
            Math.min(rw.endSec, seg.acousticRange!.endSec) -
              Math.max(rw.startSec, seg.acousticRange!.startSec),
          );
          coveredWordDur += ov;
        }
      }
    }
    segmentAnchorEval = {
      vadSegmentCount: timedSegments.length,
      referenceSpanSec: { startSec: refSpanStart, endSec: refSpanEnd },
      firstSegmentOnsetErrorMs:
        timedSegments.length > 0
          ? Number(
              (Math.abs(timedSegments[0].acousticRange!.startSec - refSpanStart) * 1000).toFixed(2),
            )
          : null,
      lastSegmentOffsetErrorMs:
        timedSegments.length > 0
          ? Number(
              (
                Math.abs(
                  timedSegments[timedSegments.length - 1].acousticRange!.endSec - refSpanEnd,
                ) * 1000
              ).toFixed(2),
            )
          : null,
      speechSpanCoverageRatio:
        refTotalWordDur > 0
          ? Number(Math.min(1, coveredWordDur / refTotalWordDur).toFixed(4))
          : null,
    };
  }

  const meanWordIou =
    ious.length > 0
      ? Number((ious.reduce((a, b) => a + b, 0) / ious.length).toFixed(4))
      : null;
  const missingWordRate =
    referenceWords.length > 0
      ? Number(((referenceWords.length - matchedPairIndices.length) / referenceWords.length).toFixed(4))
      : 0;

  return {
    datasetLabel,
    evaluationSource,
    goldVerified:
      evaluationSource === 'HUMAN_ANNOTATED_GOLD_CORPUS' ||
      evaluationSource === 'EXTERNAL_GOLD_TEXTGRID',
    metrics: baseMetrics,
    meanWordIou,
    missingWordRate,
    omittedWords,
    insertedWords,
    mismatchedWords,
    ambiguousWords,
    segmentAnchorEval,
    toleranceBreakdown,
    failureCategories: failures,
    repeatedPairsRef,
    repeatedPairsPreserved,
    matchedWordErrors,
    boundaryDistribution,
  };
}

/**
 * Compares multiple alignment requests/strategies (e.g., CTC Viterbi vs. Transducer Lattice vs. VAD Segment)
 * on the same reference words without altering engine honesty invariants.
 */
export function compareHamtaStrategies(params: {
  readonly engine?: HamtaAlignmentEngine;
  readonly strategies: readonly {
    readonly strategyId: string;
    readonly request: AlignmentRequestInput;
  }[];
  readonly referenceWords: readonly AlignmentReferenceWord[];
  readonly datasetLabel: string;
  readonly evaluationSource: AlignmentEvaluationMetrics['evaluationSource'];
}): StrategyComparisonEntry[] {
  const engine = params.engine ?? new HamtaAlignmentEngine();
  return params.strategies.map(({ strategyId, request }) => {
    const res = engine.submitAlignment(request);
    const report = evaluateHamtaComprehensive({
      result: res,
      referenceWords: params.referenceWords,
      datasetLabel: params.datasetLabel,
      evaluationSource: params.evaluationSource,
    });
    return {
      strategyId,
      backendMode: res.backendMode,
      effectiveGranularity: res.effectiveGranularity,
      report,
      latencyMs: res.latencyMs,
    };
  });
}

export function inspectGoldCorpusStatus(
  goldItemsCount: number,
): GoldCorpusHonestStatus {
  if (goldItemsCount <= 0) {
    return {
      status: 'NOT_MEASURED_NO_GOLD_CORPUS_ON_DISK',
      itemCount: 0,
      message:
        'No human-annotated Persian forced-alignment TextGrid gold corpus is bundled on disk; real-world Persian word-boundary MAE remains NOT_MEASURED.',
    };
  }
  return {
    status: 'GOLD_CORPUS_PRESENT',
    itemCount: goldItemsCount,
    message: `${goldItemsCount} verified gold annotation item(s) loaded.`,
  };
}
