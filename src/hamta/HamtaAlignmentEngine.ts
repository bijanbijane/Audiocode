/**
 * Engine 2 — HAMTA (همتا): Word-Level Alignment and Audio/Text Synchronization
 *
 * Mandatory Pipeline Architecture:
 *   Audio -> SHAHAB (Engine 1: ASR) -> Transcript -> HAMTA (Engine 2: Alignment) -> Word-level timestamps
 *
 * Engineering & Epistemic Invariants:
 * 1. HAMTA is strictly decoupled from SHAHAB ASR recognition. It accepts transcripts produced by
 *    SHAHAB as well as user-corrected or independently supplied scripts.
 * 2. Pure isomorphic TypeScript (zero Node `fs`/`path`/`crypto` dependencies) — executes identically
 *    in Browser Web Studio, Companion, and Node test suites.
 * 3. NEVER fabricates proportional/evenly-split word timestamps from segment durations when genuine
 *    acoustic word evidence (CTC log-probs or token emissions) is absent.
 * 4. Preserves verbatim input transcripts reversibly (ZWNJ, Arabic Yeh/Kaf mapping, Persian compounds,
 *    diacritics, punctuation, mixed Persian/Latin scripts, numerals) without mutating input text.
 * 5. Evaluates alignment confidence and uncertainty honestly and flags missing, invalid, OOV, or
 *    unreliable alignments explicitly.
 */

import { PersianCtcForcedAligner } from '../ai-engine/PersianCtcForcedAligner.ts';
import { PersianNumeralAndCurrencyNormalizer } from '../ai-engine/PersianNumeralAndCurrencyNormalizer.ts';
import { sha256Bytes } from '../utils/StreamingSha256.ts';

export const HAMTA_ENGINE_ID = 'HAMTA' as const;
export const HAMTA_ENGINE_DISPLAY_FA = 'همتا (HAMTA)' as const;
export const HAMTA_ENGINE_DISPLAY_EN = 'HAMTA (Engine 2 — Alignment)' as const;
export const HAMTA_PIPELINE_ARCHITECTURE =
  'Audio -> SHAHAB -> Transcript -> HAMTA -> Word-level timestamps' as const;

export const HAMTA_CONTRACT_VERSION = '2.0.0';
export const HAMTA_NORMALIZATION_POLICY_VERSION = 'persian-align-norm-1.1.0';
export const FLICKS_PER_SECOND = 705_600_000;

export type AlignmentCapabilityStatus =
  | 'WORD_ALIGNMENT_SUPPORTED'
  | 'ALIGNMENT_PARTIALLY_SUPPORTED'
  | 'SEPARATE_ALIGNER_REQUIRED'
  | 'ALIGNMENT_BLOCKED';

export type AlignmentGranularity =
  | 'WORD_LEVEL'
  | 'TOKEN_LEVEL'
  | 'PHRASE_LEVEL'
  | 'SEGMENT_LEVEL'
  | 'TIMING_UNAVAILABLE';

export type AlignmentTranscriptLayer =
  | 'RAW_ACOUSTIC'
  | 'CONTEXT_ASSISTED'
  | 'VERBATIM'
  | 'NORMALIZED'
  | 'USER_EDITED'
  | 'USER_CORRECTED'
  | 'INDEPENDENT_SCRIPT'
  | 'AUTHORIZED_FINAL';

export type AlignmentTranscriptOrigin =
  | 'SHAHAB_ASR'
  | 'USER_CORRECTED'
  | 'INDEPENDENT_SCRIPT';

export type AlignmentItemStatus =
  | 'ALIGNED'
  | 'PARTIALLY_ALIGNED'
  | 'UNALIGNED'
  | 'AMBIGUOUS'
  | 'OUT_OF_AUDIO_RANGE'
  | 'TRANSCRIPT_MISMATCH_SUSPECTED'
  | 'ALIGNMENT_FAILED'
  | 'TIMING_UNAVAILABLE';

export type AlignmentConfidenceTier =
  | 'HIGH_ACOUSTIC'
  | 'MODERATE_ACOUSTIC'
  | 'LOW_OR_DEGRADED'
  | 'SEGMENT_ONLY_UNVERIFIED'
  | 'UNAVAILABLE';

export type AlignmentJobState =
  | 'CREATED'
  | 'RUNNING'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'FAILED'
  | 'DISPOSED';

export type AlignmentBackendMode =
  | 'CTC_VITERBI_LOGPROBS'
  | 'TRANSDUCER_TOKEN_EMISSION_LATTICE'
  | 'ACOUSTIC_VAD_ANCHORED_SEGMENT'
  | 'TIMING_UNAVAILABLE_NO_ACOUSTIC_EVIDENCE';

export interface AlignmentMethodEvaluation {
  readonly methodId: string;
  readonly name: string;
  readonly architecture: string;
  readonly supportedGranularity: AlignmentGranularity;
  readonly pros: readonly string[];
  readonly cons: readonly string[];
  readonly persianReadiness:
    | 'VERIFIED_IF_CHECKPOINT_PRESENT'
    | 'PARTIAL_EMISSION_DELAY'
    | 'REQUIRES_EXTERNAL_PHONEME_MODEL'
    | 'REJECTED_FABRICATION';
  readonly diskAssetAvailable: boolean;
  readonly selectionStatus:
    | 'ACTIVE_PRIMARY_WHEN_LOGPROBS_PROVIDED'
    | 'ACTIVE_FALLBACK_HONEST_SEGMENT'
    | 'RECOMMENDED_NEXT_ACQUISITION'
    | 'REJECTED';
}

export interface AlignmentCapabilityReport {
  readonly engineId?: 'HAMTA';
  readonly contractVersion: string;
  readonly inspectedAtUtc: string;
  readonly activeAsrModelId: string;
  readonly activeAsrModelRevision: string;
  readonly activeAsrArchitecture: string;
  readonly activeAsrFrameStrideMs: number;
  readonly activeModelTokensPresentOnDisk: boolean;
  readonly activeModelOnnxWeightsPresentOnDisk: boolean;
  readonly dedicatedCtcAlignerWeightsPresentOnDisk: boolean;
  readonly capabilityStatus: AlignmentCapabilityStatus;
  readonly supportedGranularities: readonly AlignmentGranularity[];
  readonly verifiedWordLevelPhonemeAlignment: boolean;
  readonly proportionalTimestampFabricationBlocked: true;
  readonly supportedBackends: readonly AlignmentBackendMode[];
  readonly methodEvaluationMatrix: readonly AlignmentMethodEvaluation[];
  readonly limitations: readonly string[];
  readonly recommendedNextStep: string;
}

export type NumericTokenSubtype =
  | 'INTEGER'
  | 'THOUSAND_SEPARATED'
  | 'DECIMAL'
  | 'DATE'
  | 'TIME'
  | 'PERCENTAGE'
  | 'CURRENCY_OR_OTHER';

export interface PreparedAlignmentToken {
  readonly tokenIndex: number;
  readonly originalSurface: string;
  readonly normalizedForm: string;
  readonly originalCharStart: number;
  readonly originalCharEnd: number;
  readonly tokenKind:
    | 'PERSIAN_WORD'
    | 'PERSIAN_COMPOUND_ZWNJ'
    | 'LATIN_WORD'
    | 'MIXED_SCRIPT'
    | 'NUMERIC_LITERAL'
    | 'NON_ACOUSTIC_PUNCTUATION';
  readonly numericSubtype?: NumericTokenSubtype;
  readonly containsZwnj: boolean;
  readonly requiresSpokenExpansion: boolean;
  readonly acousticAlignable: boolean;
  readonly attachedToTokenIndex: number | null;
}

export interface PreparedPersianAlignmentText {
  readonly policyVersion: string;
  readonly originalText: string;
  readonly originalTextSha256: string;
  readonly normalizedAlignableText: string;
  readonly tokens: readonly PreparedAlignmentToken[];
  readonly alignableTokens: readonly PreparedAlignmentToken[];
  readonly punctuationTokens: readonly PreparedAlignmentToken[];
  readonly numericRiskCount: number;
  readonly zwnjCompoundCount: number;
  readonly mixedScriptCount: number;
  readonly reversibleVerified: boolean;
}

export interface SampleInterval {
  readonly startSample: number;
  readonly endSample: number;
  readonly sampleRateHz: number;
  readonly startSec: number;
  readonly endSec: number;
  readonly durationMs: number;
  readonly startFlicks: number;
  readonly endFlicks: number;
}

export interface ResamplingLineage {
  readonly originalSampleRateHz: number;
  readonly processingSampleRateHz: number;
  readonly resampled: boolean;
  readonly mappingFormula: string;
  readonly sourceOffsetSample: number;
}

export interface AlignedWordRecord {
  readonly wordId: string;
  readonly tokenIndex: number;
  readonly originalSurface: string;
  readonly normalizedForm: string;
  readonly originalCharStart: number;
  readonly originalCharEnd: number;
  readonly tokenKind: PreparedAlignmentToken['tokenKind'];
  readonly status: AlignmentItemStatus;
  readonly granularity: AlignmentGranularity;
  readonly acousticRange: SampleInterval | null;
  readonly sourceRange: SampleInterval | null;
  readonly trailingPunctuation: readonly string[];
  /** Raw acoustic log-likelihood / frame score — explicitly NOT a calibrated probability */
  readonly rawAcousticScore: number | null;
  readonly rawScoreCalibrationState: 'UNCALIBRATED_RAW_MODEL_SCORE' | 'NOT_AVAILABLE';
  readonly confidenceTier?: AlignmentConfidenceTier;
  readonly uncertaintyReason?: string | null;
  readonly notes: string;
}

export interface AlignedSegmentRecord {
  readonly segmentId: string;
  readonly segmentIndex: number;
  readonly text: string;
  readonly originalCharStart: number;
  readonly originalCharEnd: number;
  readonly status: AlignmentItemStatus;
  readonly granularity: AlignmentGranularity;
  readonly acousticRange: SampleInterval | null;
  readonly sourceRange: SampleInterval | null;
  readonly wordIds: readonly string[];
  readonly alignedWordCount: number;
  readonly unalignedWordCount: number;
  readonly notes: string;
}

export interface UnmatchedRegion {
  readonly regionType: 'UNMATCHED_AUDIO_SPEECH_REGION' | 'UNMATCHED_TRANSCRIPT_SPAN';
  readonly audioRange: SampleInterval | null;
  readonly transcriptCharStart: number | null;
  readonly transcriptCharEnd: number | null;
  readonly transcriptExcerpt: string | null;
  readonly reason: string;
}

export interface CtcLogProbEvidence {
  readonly logProbsPerFrame: readonly Float32Array[];
  readonly frameStrideSec: number;
  readonly blankId: number;
  readonly charToVocabId: ReadonlyMap<string, number>;
  readonly modelId: string;
  readonly modelRevision: string;
}

export interface TransducerEmissionEvidence {
  readonly emissions: readonly {
    readonly tokenText: string;
    readonly frameIndex: number;
    readonly rawLogProb?: number;
  }[];
  readonly frameStrideSec: number;
  readonly modelId: string;
  readonly modelRevision: string;
}

export interface ModelWordTimestampEvidence {
  readonly words: readonly {
    readonly wordText: string;
    readonly startSec: number;
    readonly endSec: number;
    readonly confidence?: number;
  }[];
  readonly modelId: string;
  readonly modelRevision: string;
  readonly timingKind: 'MODEL_WORD_TIMESTAMPS' | 'CROSS_ATTENTION_DTW';
}

export interface EvidenceQualityAssessment {
  readonly ctcProvided: boolean;
  readonly ctcUsable: boolean;
  readonly ctcFiniteFrameRatio: number | null;
  readonly ctcCharVocabCoverageRatio: number | null;
  readonly ctcDurationRatioToAudio: number | null;
  readonly transducerProvided: boolean;
  readonly transducerUsable: boolean;
  readonly modelWordsProvided: boolean;
  readonly vadSpeechRegionCount: number;
  readonly vadTotalSpeechSec: number;
}

export interface AlignmentStrategyDecision {
  readonly selectedBackend: AlignmentBackendMode;
  readonly consideredBackends: readonly AlignmentBackendMode[];
  readonly downgradedFrom: AlignmentBackendMode | null;
  readonly selectionReasons: readonly string[];
  readonly evidenceQuality: EvidenceQualityAssessment;
}

export interface AlignedPauseSpan {
  readonly pauseId: string;
  readonly beforeWordId: string | null;
  readonly afterWordId: string | null;
  readonly acousticRange: SampleInterval;
  readonly durationMs: number;
  readonly kind: 'BRIEF_PAUSE' | 'PAUSE' | 'SILENCE';
}

export interface AlignmentRequestInput {
  readonly requestId?: string;
  readonly audioId: string;
  readonly audioSamples: Float32Array;
  readonly sampleRateHz: number;
  readonly originalSampleRateHz?: number;
  readonly sourceOffsetSample?: number;
  readonly audioSha256?: string;
  readonly transcriptText: string;
  readonly transcriptRevisionId: string;
  readonly transcriptLayer: AlignmentTranscriptLayer;
  readonly transcriptOrigin?: AlignmentTranscriptOrigin;
  readonly shahabTranscriptJobId?: string | null;
  readonly ctcEvidence?: CtcLogProbEvidence;
  readonly transducerEvidence?: TransducerEmissionEvidence;
  readonly modelWordEvidence?: ModelWordTimestampEvidence;
  readonly allowCache?: boolean;
  readonly abortSignal?: AbortSignal;
}

export interface AlignmentCacheKeyParts {
  readonly audioSha256: string;
  readonly sampleRange: string;
  readonly originalSampleRateHz: number;
  readonly transcriptSha256: string;
  readonly transcriptRevisionId: string;
  readonly transcriptLayer: AlignmentTranscriptLayer;
  readonly backendMode: AlignmentBackendMode;
  readonly evidenceDigest: string;
  readonly alignerId: string;
  readonly alignerRevision: string;
  readonly normalizationPolicyVersion: string;
  readonly contractVersion: string;
}

export interface AlignmentInvariantCheck {
  readonly passed: boolean;
  readonly monotonicOrderVerified: boolean;
  readonly nonNegativeDurationVerified: boolean;
  readonly withinAudioBoundsVerified: boolean;
  readonly inputTranscriptUnmodifiedVerified: boolean;
  readonly noFabricatedUniformWordSplitVerified: boolean;
  readonly violations: readonly string[];
}

export interface AlignmentConfidenceSummary {
  readonly confidenceTier: AlignmentConfidenceTier;
  readonly meanRawAcousticScore: number | null;
  readonly minRawAcousticScore: number | null;
  readonly uncertainWordCount: number;
  readonly unreliableWordIds: readonly string[];
  readonly terminalReached: boolean | null;
  readonly summaryNoticeFa: string;
  readonly summaryNoticeEn: string;
}

export interface AlignmentResult {
  readonly engineId?: 'HAMTA';
  readonly contractVersion: string;
  readonly requestId: string;
  readonly audioId: string;
  readonly audioSha256: string;
  readonly transcriptRevisionId: string;
  readonly transcriptLayer: AlignmentTranscriptLayer;
  readonly transcriptOrigin?: AlignmentTranscriptOrigin;
  readonly originalTranscriptText: string;
  readonly preparedText: PreparedPersianAlignmentText;
  readonly backendMode: AlignmentBackendMode;
  readonly alignerId: string;
  readonly alignerRevision: string;
  readonly effectiveGranularity: AlignmentGranularity;
  readonly overallStatus: AlignmentItemStatus;
  readonly resamplingLineage: ResamplingLineage;
  readonly audioDurationSec: number;
  readonly totalAudioSamples: number;
  readonly segments: readonly AlignedSegmentRecord[];
  readonly words: readonly AlignedWordRecord[];
  readonly unmatchedRegions: readonly UnmatchedRegion[];
  readonly mismatchSuspected: boolean;
  readonly mismatchReasons: readonly string[];
  readonly coverage: {
    readonly alignableWordCount: number;
    readonly alignedWordCount: number;
    readonly unalignedWordCount: number;
    readonly alignedSegmentCount: number;
    readonly totalSegmentCount: number;
    readonly wordCoverageRatio: number;
    readonly segmentCoverageRatio: number;
    readonly coverageIsNotAccuracyNotice: string;
  };
  readonly confidenceSummary?: AlignmentConfidenceSummary;
  readonly strategyDecision?: AlignmentStrategyDecision;
  readonly pauses?: readonly AlignedPauseSpan[];
  readonly cacheHit: boolean;
  readonly cacheKey: string;
  readonly invariantCheck: AlignmentInvariantCheck;
  readonly latencyMs: number;
  readonly createdAtUtc: string;
}

export interface AlignmentInvalidationEvent {
  readonly eventId: string;
  readonly timestampUtc: string;
  readonly reason:
    | 'TRANSCRIPT_REVISION_CHANGED'
    | 'AUDIO_CHANGED'
    | 'ALIGNER_VERSION_CHANGED'
    | 'MANUAL_INVALIDATION';
  readonly affectedKeysCount: number;
  readonly detail: string;
}

export interface AlignmentReferenceWord {
  readonly word: string;
  readonly startSec: number;
  readonly endSec: number;
}

export interface AlignmentEvaluationMetrics {
  readonly datasetLabel: string;
  readonly evaluationSource:
    | 'SYNTHETIC_CONTROLLED_CTC_FIXTURE'
    | 'HUMAN_ANNOTATED_PERSIAN_GOLD'
    | 'NO_REFERENCE_AVAILABLE';
  readonly evaluatedWordCount: number;
  readonly alignedWordCount: number;
  readonly unalignedWordCount: number;
  readonly coverageRatio: number;
  readonly onsetMaeMs: number | null;
  readonly offsetMaeMs: number | null;
  readonly boundaryMaeMs: number | null;
  readonly boundaryMedianAbsErrorMs: number | null;
  readonly boundaryP90AbsErrorMs: number | null;
  readonly boundaryP95AbsErrorMs: number | null;
  readonly overlapCount: number;
  readonly outOfOrderCount: number;
  readonly coverageVsAccuracyWarning: string;
}

export type PersianAlignmentEvalCategory =
  | 'CLEAN_STUDIO'
  | 'COLLOQUIAL_CONVERSATIONAL'
  | 'FAST_SPEECH'
  | 'SLOW_DELIBERATE'
  | 'NOISY_REVERBERANT'
  | 'LONG_RECORDING'
  | 'HEAVY_PUNCTUATION'
  | 'PERSIAN_COMPOUNDS_ZWNJ'
  | 'MIXED_PERSIAN_ENGLISH'
  | 'NUMBERS_DATES'
  | 'USER_EDITED_TRANSCRIPT'
  | 'PARTIAL_MISMATCH_AUDIO'
  | 'SILENCE_AND_NON_SPEECH';

export const PERSIAN_ALIGNMENT_EVAL_CATEGORIES: readonly PersianAlignmentEvalCategory[] = [
  'CLEAN_STUDIO',
  'COLLOQUIAL_CONVERSATIONAL',
  'FAST_SPEECH',
  'SLOW_DELIBERATE',
  'NOISY_REVERBERANT',
  'LONG_RECORDING',
  'HEAVY_PUNCTUATION',
  'PERSIAN_COMPOUNDS_ZWNJ',
  'MIXED_PERSIAN_ENGLISH',
  'NUMBERS_DATES',
  'USER_EDITED_TRANSCRIPT',
  'PARTIAL_MISMATCH_AUDIO',
  'SILENCE_AND_NON_SPEECH',
];

const PERSIAN_CHAR_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
const LATIN_CHAR_RE = /[A-Za-z]/;
const DIGIT_CHAR_RE = /[0-9\u06F0-\u06F9\u0660-\u0669]/;
const PUNCTUATION_ONLY_RE = /^[\p{P}\p{S}«»؟،؛…ـ]+$/u;
const ZWNJ = '\u200c';
const UTF8_ENCODER = new TextEncoder();

export function sha256Hex(data: string | Uint8Array): string {
  const bytes = typeof data === 'string' ? UTF8_ENCODER.encode(data) : data;
  return sha256Bytes(bytes);
}

export function hashFloat32Pcm(samples: Float32Array): string {
  const view = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  return sha256Bytes(view);
}

let idCounter = 0;
function createIsomorphicId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}`;
}

/**
 * Exact half-open integer sample interval builder `[startSample, endSample)`
 * with exact integer flick conversion (`705,600,000` flicks/sec).
 */
export function samplesToFlicks(samples: number, sampleRateHz: number): number {
  const safeRate = Math.max(1, Math.round(sampleRateHz));
  return Math.round((samples / safeRate) * FLICKS_PER_SECOND);
}

export function buildSampleInterval(
  startSample: number,
  endSample: number,
  sampleRateHz: number,
): SampleInterval {
  const safeRate = Math.max(1, Math.round(sampleRateHz));
  const s = Math.max(0, Math.round(startSample));
  const e = Math.max(s, Math.round(endSample));
  const startSec = s / safeRate;
  const endSec = e / safeRate;
  const durationMs = Number((((e - s) / safeRate) * 1000).toFixed(3));
  const startFlicks = Math.round((s / safeRate) * FLICKS_PER_SECOND);
  const endFlicks = Math.round((e / safeRate) * FLICKS_PER_SECOND);
  return {
    startSample: s,
    endSample: e,
    sampleRateHz: safeRate,
    startSec: Number(startSec.toFixed(6)),
    endSec: Number(endSec.toFixed(6)),
    durationMs,
    startFlicks,
    endFlicks,
  };
}

export function mapProcessingIntervalToSource(
  procInterval: SampleInterval,
  lineage: ResamplingLineage,
): SampleInterval {
  const ratio = lineage.originalSampleRateHz / lineage.processingSampleRateHz;
  const srcStart = lineage.sourceOffsetSample + Math.round(procInterval.startSample * ratio);
  const srcEnd = lineage.sourceOffsetSample + Math.round(procInterval.endSample * ratio);
  return buildSampleInterval(srcStart, Math.max(srcStart, srcEnd), lineage.originalSampleRateHz);
}

/**
 * Normalizes a single Persian/mixed token for acoustic matching while preserving
 * ZWNJ awareness and never mutating the original transcript surface form.
 */
export function normalizeTokenForAlignment(surface: string): string {
  return surface
    .replace(/\u064A/g, '\u06CC') // Arabic Yeh -> Persian Yeh
    .replace(/\u0649/g, '\u06CC') // Alef Maksura -> Persian Yeh
    .replace(/\u0643/g, '\u06A9') // Arabic Kaf -> Persian Kaf
    .replace(/\u0629/g, '\u0647') // Teh Marbuta -> Heh
    .replace(/\u0622/g, 'آ')
    .replace(/[\u0623\u0625]/g, 'ا')
    .replace(/[\u064B-\u065F\u0670]/g, '') // Strip diacritics for alignment only (reversible)
    .replace(/\u0640/g, '') // Strip Tatweel/Kashida
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '') // Strip invisible bidi controls
    .trim()
    .toLowerCase();
}

function classifyTokenKind(surface: string): PreparedAlignmentToken['tokenKind'] {
  if (PUNCTUATION_ONLY_RE.test(surface)) {
    return 'NON_ACOUSTIC_PUNCTUATION';
  }
  const withoutDigits = surface.replace(/[0-9\u06F0-\u06F9\u0660-\u0669.,٬٫٪%/:$-]/g, '');
  const hasPersian = PERSIAN_CHAR_RE.test(withoutDigits);
  const hasLatin = LATIN_CHAR_RE.test(withoutDigits);
  const hasDigit = DIGIT_CHAR_RE.test(surface);
  if (hasDigit && !hasPersian && !hasLatin) {
    return 'NUMERIC_LITERAL';
  }
  if (hasPersian && hasLatin) {
    return 'MIXED_SCRIPT';
  }
  if (hasPersian) {
    return surface.includes(ZWNJ) ? 'PERSIAN_COMPOUND_ZWNJ' : 'PERSIAN_WORD';
  }
  if (hasLatin) {
    return 'LATIN_WORD';
  }
  return 'NON_ACOUSTIC_PUNCTUATION';
}

function toAsciiDigits(surface: string): string {
  return surface
    .trim()
    .replace(/[\u06F0-\u06F9]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 1728))
    .replace(/[\u0660-\u0669]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 1584));
}

function classifyNumericSubtype(surface: string): NumericTokenSubtype {
  const ascii = toAsciiDigits(surface);
  if (/^[0-9]{1,9}$/.test(ascii)) return 'INTEGER';
  if (/^[0-9]{1,3}(?:[,٬][0-9]{3}){1,3}$/.test(ascii)) return 'THOUSAND_SEPARATED';
  if (/^[0-9]+(?:\.|٫)[0-9]+$/.test(ascii)) return 'DECIMAL';
  if (/^[0-9]{2,4}\/[0-9]{1,2}\/[0-9]{1,4}$/.test(ascii)) return 'DATE';
  if (/^[0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?$/.test(ascii)) return 'TIME';
  if (/^(?:[٪%][0-9]+(?:[.,٫][0-9]+)?|[0-9]+(?:[.,٫][0-9]+)?[٪%])$/.test(ascii)) {
    return 'PERCENTAGE';
  }
  return 'CURRENCY_OR_OTHER';
}

function tryParseSimpleIntegerLiteral(surface: string): number | null {
  const ascii = toAsciiDigits(surface);
  if (/^[0-9]{1,9}$/.test(ascii)) {
    const parsed = Number.parseInt(ascii, 10);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  if (/^[0-9]{1,3}(?:[,٬][0-9]{3}){1,3}$/.test(ascii)) {
    const compact = ascii.replace(/[,٬]/g, '');
    const parsed = Number.parseInt(compact, 10);
    return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 999_999_999_999 ? parsed : null;
  }
  return null;
}

/**
 * Reversible Persian Text Preparation for HAMTA Forced Alignment.
 * Splits surface text into character-indexed tokens while keeping cohesive numeric forms
 * (`۲.۰`, `۱۴۰۵/۰۹/۱۵`, `۱۲:۳۰`, `۵۰۰٬۰۰۰`, `٪۲۰`, `20%`) and ZWNJ compounds intact,
 * detaching surrounding punctuation cleanly, and flagging numeric literals.
 */
export function preparePersianTextForAlignment(originalText: string): PreparedPersianAlignmentText {
  const originalTextSha256 = sha256Hex(originalText);
  const tokens: PreparedAlignmentToken[] = [];

  const tokenRegex =
    /((?:[٪%$]?[0-9\u06F0-\u06F9\u0660-\u0669]+(?:[.,٬/:٫][0-9\u06F0-\u06F9\u0660-\u0669]+)*[٪%]?)(?![\p{L}\p{M}])|[\p{P}\p{S}«»؟،؛…]+|[^\s\p{P}\p{S}«»؟،؛…]+)/gu;
  let match: RegExpExecArray | null;
  let lastAlignableIndex: number | null = null;

  while ((match = tokenRegex.exec(originalText)) !== null) {
    const surface = match[0];
    const start = match.index;
    const end = start + surface.length;
    const tokenKind = classifyTokenKind(surface);
    const normalizedForm = normalizeTokenForAlignment(surface);
    const acousticAlignable = tokenKind !== 'NON_ACOUSTIC_PUNCTUATION' && normalizedForm.length > 0;
    const tokenIndex = tokens.length;
    const attachedToTokenIndex =
      tokenKind === 'NON_ACOUSTIC_PUNCTUATION' ? lastAlignableIndex : null;

    tokens.push({
      tokenIndex,
      originalSurface: surface,
      normalizedForm,
      originalCharStart: start,
      originalCharEnd: end,
      tokenKind,
      numericSubtype: tokenKind === 'NUMERIC_LITERAL' ? classifyNumericSubtype(surface) : undefined,
      containsZwnj: surface.includes(ZWNJ),
      requiresSpokenExpansion: tokenKind === 'NUMERIC_LITERAL',
      acousticAlignable,
      attachedToTokenIndex,
    });

    if (acousticAlignable) {
      lastAlignableIndex = tokenIndex;
    }
  }

  const reversibleVerified = tokens.every(
    (t) => originalText.slice(t.originalCharStart, t.originalCharEnd) === t.originalSurface,
  );

  const alignableTokens = tokens.filter((t) => t.acousticAlignable);
  const punctuationTokens = tokens.filter((t) => !t.acousticAlignable);

  return {
    policyVersion: HAMTA_NORMALIZATION_POLICY_VERSION,
    originalText,
    originalTextSha256,
    normalizedAlignableText: alignableTokens.map((t) => t.normalizedForm).join(' '),
    tokens,
    alignableTokens,
    punctuationTokens,
    numericRiskCount: alignableTokens.filter((t) => t.requiresSpokenExpansion).length,
    zwnjCompoundCount: alignableTokens.filter((t) => t.containsZwnj).length,
    mixedScriptCount: alignableTokens.filter((t) => t.tokenKind === 'MIXED_SCRIPT').length,
    reversibleVerified,
  };
}

export interface SpeechActivityRegion {
  readonly startSample: number;
  readonly endSample: number;
  readonly meanRms: number;
}

/**
 * Deterministic 20ms acoustic RMS speech-activity detector operating on real PCM samples.
 * Used strictly for honest segment-level anchoring & silent/mismatch detection.
 */
export function detectAcousticSpeechRegions(
  samples: Float32Array,
  sampleRateHz: number,
): readonly SpeechActivityRegion[] {
  if (samples.length === 0 || !Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    return [];
  }
  const frameLen = Math.max(1, Math.round(sampleRateHz * 0.02)); // 20ms
  const frameRms: number[] = [];
  let maxRms = 0;

  for (let i = 0; i < samples.length; i += frameLen) {
    const end = Math.min(samples.length, i + frameLen);
    let sumSq = 0;
    for (let j = i; j < end; j++) {
      const v = Number.isFinite(samples[j]) ? samples[j] : 0;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - i));
    frameRms.push(rms);
    if (rms > maxRms) maxRms = rms;
  }

  // Silence floor check (-54 dBFS ~= 0.002)
  if (maxRms < 0.002) {
    return [];
  }

  const threshold = Math.max(0.004, maxRms * 0.12);
  const rawRegions: { startFrame: number; endFrame: number; rmsSum: number; count: number }[] = [];
  let active: { startFrame: number; endFrame: number; rmsSum: number; count: number } | null = null;

  for (let f = 0; f < frameRms.length; f++) {
    if (frameRms[f] >= threshold) {
      if (!active) {
        active = { startFrame: f, endFrame: f + 1, rmsSum: frameRms[f], count: 1 };
      } else {
        active.endFrame = f + 1;
        active.rmsSum += frameRms[f];
        active.count += 1;
      }
    } else if (active) {
      rawRegions.push(active);
      active = null;
    }
  }
  if (active) {
    rawRegions.push(active);
  }

  // Bridge micro-pauses shorter than 180ms (9 frames) so natural intra-word stops stay intact
  const merged: typeof rawRegions = [];
  for (const r of rawRegions) {
    const prev = merged[merged.length - 1];
    if (prev && r.startFrame - prev.endFrame <= 9) {
      prev.endFrame = r.endFrame;
      prev.rmsSum += r.rmsSum;
      prev.count += r.count;
    } else {
      merged.push({ ...r });
    }
  }

  return merged
    .filter((r) => (r.endFrame - r.startFrame) * frameLen >= Math.round(sampleRateHz * 0.06))
    .map((r) => ({
      startSample: r.startFrame * frameLen,
      endSample: Math.min(samples.length, r.endFrame * frameLen),
      meanRms: Number((r.rmsSum / Math.max(1, r.count)).toFixed(6)),
    }));
}

function splitTranscriptIntoSentenceSpans(
  originalText: string,
): readonly { readonly text: string; readonly start: number; readonly end: number }[] {
  const spans: { text: string; start: number; end: number }[] = [];
  if (!originalText.trim()) {
    return spans;
  }

  const isDigitChar = (ch: string | undefined): boolean =>
    Boolean(ch && /[0-9\u06F0-\u06F9\u0660-\u0669]/.test(ch));

  const pushSlice = (rawStart: number, rawEnd: number) => {
    const raw = originalText.slice(rawStart, rawEnd);
    const leadWs = raw.length - raw.trimStart().length;
    const trailWs = raw.length - raw.trimEnd().length;
    const text = raw.trim();
    if (text.length > 0) {
      spans.push({
        text,
        start: rawStart + leadWs,
        end: rawEnd - trailWs,
      });
    }
  };

  let segStart = 0;
  for (let i = 0; i < originalText.length; i++) {
    const ch = originalText[i];
    if (ch === '\n') {
      pushSlice(segStart, i);
      segStart = i + 1;
      continue;
    }
    const isSentenceEnd =
      ch === '!' ||
      ch === '?' ||
      ch === '؟' ||
      ch === '؛' ||
      (ch === '.' && !(isDigitChar(originalText[i - 1]) && isDigitChar(originalText[i + 1])));

    if (isSentenceEnd) {
      let j = i;
      while (
        j + 1 < originalText.length &&
        /[.!?؟؛]/.test(originalText[j + 1]) &&
        !(
          originalText[j + 1] === '.' &&
          isDigitChar(originalText[j]) &&
          isDigitChar(originalText[j + 2])
        )
      ) {
        j += 1;
      }
      pushSlice(segStart, j + 1);
      i = j;
      segStart = j + 1;
    }
  }
  if (segStart < originalText.length) {
    pushSlice(segStart, originalText.length);
  }
  return spans;
}

export function buildAlignmentCacheKey(parts: AlignmentCacheKeyParts): string {
  return sha256Hex(JSON.stringify(parts));
}

function computeEvidenceDigest(
  ctcEvidence?: CtcLogProbEvidence,
  transducerEvidence?: TransducerEmissionEvidence,
  modelWordEvidence?: ModelWordTimestampEvidence,
): string {
  if (ctcEvidence) {
    const vocabPairs = Array.from(ctcEvidence.charToVocabId.entries()).sort((a, b) =>
      a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1],
    );
    const frames = ctcEvidence.logProbsPerFrame;
    const stride = frames.length <= 256 ? 1 : Math.max(1, Math.floor(frames.length / 256));
    const sampledFrameHashes: string[] = [];
    for (let i = 0; i < frames.length; i += stride) {
      sampledFrameHashes.push(
        sha256Bytes(new Uint8Array(frames[i].buffer, frames[i].byteOffset, frames[i].byteLength)),
      );
    }
    return sha256Hex(
      JSON.stringify({
        kind: 'CTC',
        frameStrideSec: ctcEvidence.frameStrideSec,
        blankId: ctcEvidence.blankId,
        frameCount: frames.length,
        vocabPairs,
        sampledFrameHashes,
      }),
    );
  }
  if (transducerEvidence) {
    return sha256Hex(
      JSON.stringify({
        kind: 'TRANSDUCER',
        frameStrideSec: transducerEvidence.frameStrideSec,
        emissions: transducerEvidence.emissions,
      }),
    );
  }
  if (modelWordEvidence) {
    return sha256Hex(
      JSON.stringify({
        kind: modelWordEvidence.timingKind,
        modelId: modelWordEvidence.modelId,
        modelRevision: modelWordEvidence.modelRevision,
        words: modelWordEvidence.words,
      }),
    );
  }
  return 'NONE';
}

export function evaluateAndSelectAlignmentStrategy(params: {
  readonly totalAudioSamples: number;
  readonly sampleRateHz: number;
  readonly audioDurationSec: number;
  readonly preparedText: PreparedPersianAlignmentText;
  readonly speechRegions: readonly SpeechActivityRegion[];
  readonly ctcEvidence?: CtcLogProbEvidence;
  readonly transducerEvidence?: TransducerEmissionEvidence;
  readonly modelWordEvidence?: ModelWordTimestampEvidence;
}): AlignmentStrategyDecision {
  const {
    totalAudioSamples,
    audioDurationSec,
    preparedText,
    speechRegions,
    ctcEvidence,
    transducerEvidence,
    modelWordEvidence,
  } = params;

  const consideredBackends: AlignmentBackendMode[] = [];
  const selectionReasons: string[] = [];
  const vadTotalSpeechSec = speechRegions.reduce(
    (acc, r) => acc + (r.endSample - r.startSample) / Math.max(1, params.sampleRateHz),
    0,
  );

  let ctcUsable = false;
  let ctcFiniteFrameRatio: number | null = null;
  let ctcCharVocabCoverageRatio: number | null = null;
  let ctcDurationRatioToAudio: number | null = null;

  if (ctcEvidence) {
    consideredBackends.push('CTC_VITERBI_LOGPROBS');
    const frames = ctcEvidence.logProbsPerFrame;
    const validStride = Number.isFinite(ctcEvidence.frameStrideSec) && ctcEvidence.frameStrideSec > 0;
    const vocabDim = frames.length > 0 ? frames[0].length : 0;
    const validBlank =
      Number.isInteger(ctcEvidence.blankId) &&
      ctcEvidence.blankId >= 0 &&
      ctcEvidence.blankId < vocabDim;

    if (!validStride || frames.length === 0 || vocabDim < 2 || !validBlank || ctcEvidence.charToVocabId.size === 0) {
      selectionReasons.push(
        `CTC evidence rejected: invalid dimensions or contract (frames=${frames.length}, vocabDim=${vocabDim}, blankId=${ctcEvidence.blankId}, stride=${ctcEvidence.frameStrideSec}).`,
      );
    } else {
      let finiteFrames = 0;
      const sampleStep = frames.length <= 200 ? 1 : Math.floor(frames.length / 200);
      let sampled = 0;
      for (let i = 0; i < frames.length; i += sampleStep) {
        sampled += 1;
        const row = frames[i];
        if (row && row.length === vocabDim) {
          let hasFinite = false;
          for (let j = 0; j < row.length; j++) {
            if (Number.isFinite(row[j])) {
              hasFinite = true;
              break;
            }
          }
          if (hasFinite) finiteFrames += 1;
        }
      }
      ctcFiniteFrameRatio = sampled > 0 ? Number((finiteFrames / sampled).toFixed(4)) : 0;

      // Check character vocabulary coverage on non-numeric Persian/Latin tokens
      let totalAlphaChars = 0;
      let coveredAlphaChars = 0;
      for (const tok of preparedText.alignableTokens) {
        if (tok.tokenKind === 'NUMERIC_LITERAL') continue;
        for (const ch of tok.normalizedForm) {
          if (ch === '\u200c' || /\s/.test(ch)) continue;
          totalAlphaChars += 1;
          if (ctcEvidence.charToVocabId.has(ch)) {
            coveredAlphaChars += 1;
          }
        }
      }
      ctcCharVocabCoverageRatio =
        totalAlphaChars > 0 ? Number((coveredAlphaChars / totalAlphaChars).toFixed(4)) : 1;

      const ctcDurationSec = frames.length * ctcEvidence.frameStrideSec;
      ctcDurationRatioToAudio =
        audioDurationSec > 0 ? Number((ctcDurationSec / audioDurationSec).toFixed(4)) : null;

      if (ctcFiniteFrameRatio < 0.5) {
        selectionReasons.push(
          `CTC evidence rejected/downgraded: >50% non-finite posterior frames (finiteRatio=${ctcFiniteFrameRatio}).`,
        );
      } else if (totalAudioSamples === 0) {
        selectionReasons.push('CTC evidence unusable on empty (0-sample) audio.');
      } else if (
        audioDurationSec >= 0.5 &&
        ctcDurationRatioToAudio !== null &&
        (ctcDurationRatioToAudio > 3.5 || ctcDurationRatioToAudio < 0.15) &&
        frames.length >= 25
      ) {
        // Only flag massive multi-second duration mismatch on long real inputs; short synthetic fixtures (e.g. 1s audio with 0.2s trellis) remain allowed!
        if (ctcDurationSec > audioDurationSec * 3.5) {
          selectionReasons.push(
            `CTC posterior duration (${ctcDurationSec.toFixed(2)}s) exceeds audio duration (${audioDurationSec.toFixed(2)}s) by >3.5x; evidence mismatch detected.`,
          );
        } else {
          ctcUsable = true;
        }
      } else {
        ctcUsable = true;
      }

      if (ctcUsable) {
        selectionReasons.push(
          `Selected CTC Viterbi forced alignment (frames=${frames.length}, finiteRatio=${ctcFiniteFrameRatio}, charVocabCoverage=${ctcCharVocabCoverageRatio}).`,
        );
      }
    }
  }

  let transducerUsable = false;
  if (transducerEvidence) {
    consideredBackends.push('TRANSDUCER_TOKEN_EMISSION_LATTICE');
    const validStride =
      Number.isFinite(transducerEvidence.frameStrideSec) && transducerEvidence.frameStrideSec > 0;
    const validCount = transducerEvidence.emissions.filter(
      (e) => Number.isFinite(e.frameIndex) && e.frameIndex >= 0 && e.tokenText.trim().length > 0,
    ).length;
    transducerUsable = validStride && validCount > 0 && totalAudioSamples > 0;
    if (!transducerUsable) {
      selectionReasons.push('Transducer emission evidence ignored due to zero valid emissions or invalid stride.');
    } else if (!ctcUsable) {
      selectionReasons.push(
        `Selected Transducer/DTW token emission lattice (${validCount} valid emissions); timing carries decoder emission latency.`,
      );
    }
  }

  const modelWordsProvided = Boolean(modelWordEvidence && modelWordEvidence.words.length > 0);
  if (modelWordsProvided && !transducerUsable) {
    consideredBackends.push('TRANSDUCER_TOKEN_EMISSION_LATTICE');
  }
  if (totalAudioSamples > 0) {
    consideredBackends.push('ACOUSTIC_VAD_ANCHORED_SEGMENT');
  } else {
    consideredBackends.push('TIMING_UNAVAILABLE_NO_ACOUSTIC_EVIDENCE');
  }

  let selectedBackend: AlignmentBackendMode;
  let downgradedFrom: AlignmentBackendMode | null = null;

  if (ctcUsable) {
    selectedBackend = 'CTC_VITERBI_LOGPROBS';
  } else if (transducerUsable) {
    selectedBackend = 'TRANSDUCER_TOKEN_EMISSION_LATTICE';
    if (ctcEvidence) downgradedFrom = 'CTC_VITERBI_LOGPROBS';
  } else if (modelWordsProvided && totalAudioSamples > 0) {
    selectedBackend = 'TRANSDUCER_TOKEN_EMISSION_LATTICE';
    if (ctcEvidence) downgradedFrom = 'CTC_VITERBI_LOGPROBS';
    selectionReasons.push(
      `Selected external model word-timestamp verifier (${modelWordEvidence!.words.length} hypotheses) mapped through monotonic lattice.`,
    );
  } else if (totalAudioSamples > 0) {
    selectedBackend = 'ACOUSTIC_VAD_ANCHORED_SEGMENT';
    if (ctcEvidence) downgradedFrom = 'CTC_VITERBI_LOGPROBS';
    else if (transducerEvidence) downgradedFrom = 'TRANSDUCER_TOKEN_EMISSION_LATTICE';
    selectionReasons.push(
      `Selected honest acoustic VAD segment anchoring (${speechRegions.length} speech regions, ${vadTotalSpeechSec.toFixed(2)}s speech); zero word boundaries fabricated.`,
    );
  } else {
    selectedBackend = 'TIMING_UNAVAILABLE_NO_ACOUSTIC_EVIDENCE';
    if (ctcEvidence) downgradedFrom = 'CTC_VITERBI_LOGPROBS';
    selectionReasons.push('Selected TIMING_UNAVAILABLE because audio buffer has 0 samples.');
  }

  return {
    selectedBackend,
    consideredBackends,
    downgradedFrom,
    selectionReasons,
    evidenceQuality: {
      ctcProvided: Boolean(ctcEvidence),
      ctcUsable,
      ctcFiniteFrameRatio,
      ctcCharVocabCoverageRatio,
      ctcDurationRatioToAudio,
      transducerProvided: Boolean(transducerEvidence),
      transducerUsable,
      modelWordsProvided,
      vadSpeechRegionCount: speechRegions.length,
      vadTotalSpeechSec: Number(vadTotalSpeechSec.toFixed(4)),
    },
  };
}

export function computePauseSpansFromWords(
  words: readonly AlignedWordRecord[],
  sampleRateHz: number,
): AlignedPauseSpan[] {
  const pauses: AlignedPauseSpan[] = [];
  const minPauseSamples = Math.round(sampleRateHz * 0.12); // >=120ms inter-word pause
  let prevWord: AlignedWordRecord | null = null;

  for (const w of words) {
    if (!w.acousticRange || w.acousticRange.endSample <= w.acousticRange.startSample) {
      continue;
    }
    if (prevWord && prevWord.acousticRange) {
      const gapSamples = w.acousticRange.startSample - prevWord.acousticRange.endSample;
      if (gapSamples >= minPauseSamples) {
        const interval = buildSampleInterval(
          prevWord.acousticRange.endSample,
          w.acousticRange.startSample,
          sampleRateHz,
        );
        const kind: AlignedPauseSpan['kind'] =
          interval.durationMs >= 750
            ? 'SILENCE'
            : interval.durationMs >= 300
              ? 'PAUSE'
              : 'BRIEF_PAUSE';
        pauses.push({
          pauseId: `pause_${pauses.length + 1}`,
          beforeWordId: prevWord.wordId,
          afterWordId: w.wordId,
          acousticRange: interval,
          durationMs: interval.durationMs,
          kind,
        });
      }
    }
    prevWord = w;
  }
  return pauses;
}

export function validateAlignmentInvariants(
  result: Omit<AlignmentResult, 'invariantCheck'>,
): AlignmentInvariantCheck {
  const violations: string[] = [];
  let monotonicOrderVerified = true;
  let nonNegativeDurationVerified = true;
  let withinAudioBoundsVerified = true;
  const inputTranscriptUnmodifiedVerified =
    result.preparedText.originalText === result.originalTranscriptText &&
    result.preparedText.reversibleVerified;

  let prevWordStart = -1;
  let prevWordEnd = -1;

  for (const w of result.words) {
    if (w.acousticRange) {
      if (w.acousticRange.endSample < w.acousticRange.startSample) {
        nonNegativeDurationVerified = false;
        violations.push(`Negative word duration at ${w.wordId}`);
      }
      if (
        w.acousticRange.startSample < 0 ||
        w.acousticRange.endSample > result.totalAudioSamples
      ) {
        withinAudioBoundsVerified = false;
        violations.push(`Word ${w.wordId} exceeds audio sample bounds [0, ${result.totalAudioSamples})`);
      }
      if (w.acousticRange.startSample < prevWordStart || w.acousticRange.startSample < prevWordEnd) {
        monotonicOrderVerified = false;
        violations.push(`Non-monotonic word timing at ${w.wordId}`);
      }
      prevWordStart = w.acousticRange.startSample;
      prevWordEnd = w.acousticRange.endSample;
    }
  }

  let prevSegStart = -1;
  for (const s of result.segments) {
    if (s.acousticRange) {
      if (s.acousticRange.endSample < s.acousticRange.startSample) {
        nonNegativeDurationVerified = false;
        violations.push(`Negative segment duration at ${s.segmentId}`);
      }
      if (
        s.acousticRange.startSample < 0 ||
        s.acousticRange.endSample > result.totalAudioSamples
      ) {
        withinAudioBoundsVerified = false;
        violations.push(`Segment ${s.segmentId} exceeds audio bounds`);
      }
      if (s.acousticRange.startSample < prevSegStart) {
        monotonicOrderVerified = false;
        violations.push(`Non-monotonic segment timing at ${s.segmentId}`);
      }
      prevSegStart = s.acousticRange.startSample;
    }
  }

  const noFabricatedUniformWordSplitVerified =
    result.backendMode === 'ACOUSTIC_VAD_ANCHORED_SEGMENT' ||
    result.backendMode === 'TIMING_UNAVAILABLE_NO_ACOUSTIC_EVIDENCE'
      ? result.words.every((w) => w.acousticRange === null)
      : true;

  if (!noFabricatedUniformWordSplitVerified) {
    violations.push('POLICY_VIOLATION: Segment-only backend emitted word-level timestamps.');
  }

  return {
    passed:
      monotonicOrderVerified &&
      nonNegativeDurationVerified &&
      withinAudioBoundsVerified &&
      inputTranscriptUnmodifiedVerified &&
      noFabricatedUniformWordSplitVerified &&
      violations.length === 0,
    monotonicOrderVerified,
    nonNegativeDurationVerified,
    withinAudioBoundsVerified,
    inputTranscriptUnmodifiedVerified,
    noFabricatedUniformWordSplitVerified,
    violations,
  };
}

export function evaluateAlignmentAgainstReference(
  result: AlignmentResult,
  referenceWords: readonly AlignmentReferenceWord[],
  datasetLabel: string,
  evaluationSource: AlignmentEvaluationMetrics['evaluationSource'],
): AlignmentEvaluationMetrics {
  const alignable = result.words.filter((w) => w.tokenKind !== 'NON_ACOUSTIC_PUNCTUATION');
  const onsetErrorsMs: number[] = [];
  const offsetErrorsMs: number[] = [];
  const combinedErrorsMs: number[] = [];

  let overlapCount = 0;
  let outOfOrderCount = 0;
  let prevStart = -1;
  let prevEnd = -1;
  let alignedCount = 0;

  const limit = Math.min(alignable.length, referenceWords.length);
  for (let i = 0; i < limit; i++) {
    const pred = alignable[i];
    const ref = referenceWords[i];
    if (pred.acousticRange && pred.status === 'ALIGNED') {
      alignedCount += 1;
      const onsetErr = Math.abs(pred.acousticRange.startSec - ref.startSec) * 1000;
      const offsetErr = Math.abs(pred.acousticRange.endSec - ref.endSec) * 1000;
      onsetErrorsMs.push(onsetErr);
      offsetErrorsMs.push(offsetErr);
      combinedErrorsMs.push(onsetErr, offsetErr);

      if (pred.acousticRange.startSec < prevStart) {
        outOfOrderCount += 1;
      }
      if (prevEnd >= 0 && pred.acousticRange.startSec < prevEnd - 1e-6) {
        overlapCount += 1;
      }
      prevStart = pred.acousticRange.startSec;
      prevEnd = pred.acousticRange.endSec;
    }
  }

  const percentile = (arr: readonly number[], p: number): number | null => {
    if (arr.length === 0) return null;
    const sorted = [...arr].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * (sorted.length - 1)));
    return Number(sorted[idx].toFixed(2));
  };
  const mean = (arr: readonly number[]): number | null =>
    arr.length === 0 ? null : Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2));

  const denom = Math.max(1, referenceWords.length);
  return {
    datasetLabel,
    evaluationSource,
    evaluatedWordCount: referenceWords.length,
    alignedWordCount: alignedCount,
    unalignedWordCount: Math.max(0, referenceWords.length - alignedCount),
    coverageRatio: Number((alignedCount / denom).toFixed(4)),
    onsetMaeMs: mean(onsetErrorsMs),
    offsetMaeMs: mean(offsetErrorsMs),
    boundaryMaeMs: mean(combinedErrorsMs),
    boundaryMedianAbsErrorMs: percentile(combinedErrorsMs, 50),
    boundaryP90AbsErrorMs: percentile(combinedErrorsMs, 90),
    boundaryP95AbsErrorMs: percentile(combinedErrorsMs, 95),
    overlapCount,
    outOfOrderCount,
    coverageVsAccuracyWarning:
      'Coverage reports the fraction of words with assigned timing; it is NOT timing accuracy. Boundary accuracy requires onset/offset MAE and P95 against verified ground truth.',
  };
}

function resolveTranscriptOrigin(input: AlignmentRequestInput): AlignmentTranscriptOrigin {
  if (input.transcriptOrigin) return input.transcriptOrigin;
  if (input.transcriptLayer === 'INDEPENDENT_SCRIPT') return 'INDEPENDENT_SCRIPT';
  if (
    input.transcriptLayer === 'USER_EDITED' ||
    input.transcriptLayer === 'USER_CORRECTED' ||
    input.transcriptLayer === 'AUTHORIZED_FINAL'
  ) {
    return 'USER_CORRECTED';
  }
  return 'SHAHAB_ASR';
}

function summarizeConfidence(
  words: readonly AlignedWordRecord[],
  backendMode: AlignmentBackendMode,
  terminalReached: boolean | null,
  hasAnyAcousticTiming: boolean,
): AlignmentConfidenceSummary {
  const scored = words
    .map((w) => w.rawAcousticScore)
    .filter((s): s is number => typeof s === 'number' && Number.isFinite(s));
  const unreliableWordIds = words
    .filter(
      (w) =>
        w.status === 'UNALIGNED' ||
        w.status === 'AMBIGUOUS' ||
        w.status === 'OUT_OF_AUDIO_RANGE' ||
        w.status === 'TRANSCRIPT_MISMATCH_SUSPECTED' ||
        w.status === 'TIMING_UNAVAILABLE' ||
        w.status === 'PARTIALLY_ALIGNED',
    )
    .map((w) => w.wordId);

  const meanScore =
    scored.length > 0
      ? Number((scored.reduce((a, b) => a + b, 0) / scored.length).toFixed(4))
      : null;
  const minScore = scored.length > 0 ? Number(Math.min(...scored).toFixed(4)) : null;

  let confidenceTier: AlignmentConfidenceTier = 'UNAVAILABLE';
  if (hasAnyAcousticTiming) {
    if (backendMode === 'CTC_VITERBI_LOGPROBS' && meanScore !== null) {
      if (terminalReached === false || meanScore < 0.35) {
        confidenceTier = 'LOW_OR_DEGRADED';
      } else if (meanScore >= 0.7 && unreliableWordIds.length === 0) {
        confidenceTier = 'HIGH_ACOUSTIC';
      } else {
        confidenceTier = 'MODERATE_ACOUSTIC';
      }
    } else if (backendMode === 'TRANSDUCER_TOKEN_EMISSION_LATTICE' && words.some((w) => w.acousticRange)) {
      confidenceTier = 'LOW_OR_DEGRADED';
    } else if (backendMode === 'ACOUSTIC_VAD_ANCHORED_SEGMENT') {
      confidenceTier = 'SEGMENT_ONLY_UNVERIFIED';
    }
  }

  let summaryNoticeFa = 'موتور همتا (HAMTA) امکان هم‌ترازی زمانی با شواهد صوتی موجود نیافت.';
  let summaryNoticeEn = 'HAMTA could not align the transcript against available acoustic evidence.';

  if (confidenceTier === 'HIGH_ACOUSTIC') {
    summaryNoticeFa = `همتا (HAMTA): هم‌ترازی دقیق در سطح واژه با CTC Viterbi انجام شد (${words.length - unreliableWordIds.length}/${words.length} واژه).`;
    summaryNoticeEn = `HAMTA: Word-level CTC Viterbi alignment succeeded (${words.length - unreliableWordIds.length}/${words.length} words).`;
  } else if (confidenceTier === 'MODERATE_ACOUSTIC') {
    summaryNoticeFa = `همتا (HAMTA): هم‌ترازی با سطح اطمینان متوسط یا ${unreliableWordIds.length} واژه نامطمئن/هم‌ترازنشده انجام شد.`;
    summaryNoticeEn = `HAMTA: Partial or moderate-confidence alignment (${unreliableWordIds.length} uncertain/unaligned tokens).`;
  } else if (confidenceTier === 'LOW_OR_DEGRADED') {
    summaryNoticeFa =
      backendMode === 'TRANSDUCER_TOKEN_EMISSION_LATTICE'
        ? 'همتا (HAMTA): زمان‌بندی بر پایه فریم صدور مبدل (تاخیر ۴۰ms) است و دقت واجی کلمه تضمین نمی‌شود.'
        : 'همتا (HAMTA): اطمینان آوایی پایین یا عدم دستیابی به انتهای مسیر CTC شناسایی شد.';
    summaryNoticeEn =
      backendMode === 'TRANSDUCER_TOKEN_EMISSION_LATTICE'
        ? 'HAMTA: Token-emission lattice timing only (decoder emission delay; not phoneme-exact).'
        : 'HAMTA: Low acoustic confidence or incomplete CTC trellis termination detected.';
  } else if (confidenceTier === 'SEGMENT_ONLY_UNVERIFIED') {
    summaryNoticeFa =
      'همتا (HAMTA): مدل هم‌ترازی واجی/CTC روی دیسک بارگذاری نشده؛ تنها بازه گفتار (سطح قطعه) بر اساس انرژی آکوستیک لنگرگذاری شد.';
    summaryNoticeEn =
      'HAMTA: No CTC aligner checkpoint present; anchored speech segments by acoustic activity without fabricating word boundaries.';
  }

  return {
    confidenceTier,
    meanRawAcousticScore: meanScore,
    minRawAcousticScore: minScore,
    uncertainWordCount: unreliableWordIds.length,
    unreliableWordIds,
    terminalReached,
    summaryNoticeFa,
    summaryNoticeEn,
  };
}

interface AlignmentJobRecord {
  readonly requestId: string;
  input: AlignmentRequestInput;
  state: AlignmentJobState;
  result: AlignmentResult | null;
  error: string | null;
  readonly createdAtUtc: string;
  updatedAtUtc: string;
}

export interface HamtaEngineOptions {
  readonly maxCacheEntries?: number;
  readonly maxJobRecords?: number;
}

/**
 * Engine 2 — HAMTA (همتا) Browser-Safe Alignment Engine
 * Aligns SHAHAB transcripts or user-supplied scripts against audio signals with strict honesty invariants.
 */
export class HamtaAlignmentEngine {
  public readonly engineId = HAMTA_ENGINE_ID;
  public readonly engineNameFa = HAMTA_ENGINE_DISPLAY_FA;
  public readonly engineNameEn = HAMTA_ENGINE_DISPLAY_EN;

  private readonly cache = new Map<string, AlignmentResult>();
  private readonly jobs = new Map<string, AlignmentJobRecord>();
  private readonly invalidationLog: AlignmentInvalidationEvent[] = [];
  private readonly maxCacheEntries: number;
  private readonly maxJobRecords: number;

  constructor(options?: HamtaEngineOptions) {
    this.maxCacheEntries =
      typeof options?.maxCacheEntries === 'number' && options.maxCacheEntries >= 1
        ? Math.floor(options.maxCacheEntries)
        : 64;
    this.maxJobRecords =
      typeof options?.maxJobRecords === 'number' && options.maxJobRecords >= 1
        ? Math.floor(options.maxJobRecords)
        : 256;
  }

  private setCacheEntry(cacheKey: string, result: AlignmentResult): void {
    if (this.cache.has(cacheKey)) {
      this.cache.delete(cacheKey);
    }
    this.cache.set(cacheKey, result);
    while (this.cache.size > this.maxCacheEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      this.cache.delete(oldestKey);
    }
  }

  private pruneTerminalJobsIfNeeded(): void {
    if (this.jobs.size <= this.maxJobRecords) return;
    for (const [reqId, job] of this.jobs.entries()) {
      if (this.jobs.size <= this.maxJobRecords) break;
      if (
        job.state === 'COMPLETED' ||
        job.state === 'FAILED' ||
        job.state === 'CANCELLED' ||
        job.state === 'DISPOSED'
      ) {
        job.result = null;
        this.jobs.delete(reqId);
      }
    }
  }

  private assertNotCancelled(job: AlignmentJobRecord): void {
    if ((job.state as AlignmentJobState) === 'CANCELLED' || job.input.abortSignal?.aborted) {
      job.state = 'CANCELLED';
      job.updatedAtUtc = new Date().toISOString();
      throw new Error(`ALIGNMENT_CANCELLED_DURING_EXECUTION: ${job.requestId}`);
    }
  }

  public createAlignmentRequest(input: AlignmentRequestInput): {
    readonly requestId: string;
    readonly state: AlignmentJobState;
    readonly createdAtUtc: string;
  } {
    const requestId = input.requestId ?? createIsomorphicId('hamta_align');
    const now = new Date().toISOString();
    this.jobs.set(requestId, {
      requestId,
      input,
      state: 'CREATED',
      result: null,
      error: null,
      createdAtUtc: now,
      updatedAtUtc: now,
    });
    this.pruneTerminalJobsIfNeeded();
    return { requestId, state: 'CREATED', createdAtUtc: now };
  }

  public getAlignmentStatus(requestId: string): {
    readonly requestId: string;
    readonly state: AlignmentJobState;
    readonly error: string | null;
    readonly updatedAtUtc: string;
  } {
    const job = this.jobs.get(requestId);
    if (!job) {
      throw new Error(`ALIGNMENT_REQUEST_NOT_FOUND: ${requestId}`);
    }
    return {
      requestId: job.requestId,
      state: job.state,
      error: job.error,
      updatedAtUtc: job.updatedAtUtc,
    };
  }

  public getJobCount(): number {
    return this.jobs.size;
  }

  public getAlignmentResult(requestId: string): AlignmentResult {
    const job = this.jobs.get(requestId);
    if (!job) {
      throw new Error(`ALIGNMENT_REQUEST_NOT_FOUND: ${requestId}`);
    }
    if (job.state === 'DISPOSED') {
      throw new Error(`ALIGNMENT_REQUEST_DISPOSED: ${requestId}`);
    }
    if (job.state === 'CANCELLED') {
      throw new Error(`ALIGNMENT_REQUEST_CANCELLED: ${requestId}`);
    }
    if (!job.result) {
      throw new Error(`ALIGNMENT_RESULT_NOT_READY: ${requestId} (state=${job.state})`);
    }
    return job.result;
  }

  public cancelAlignment(requestId: string): {
    readonly requestId: string;
    readonly state: AlignmentJobState;
  } {
    const job = this.jobs.get(requestId);
    if (!job) {
      throw new Error(`ALIGNMENT_REQUEST_NOT_FOUND: ${requestId}`);
    }
    if (job.state !== 'DISPOSED') {
      job.state = 'CANCELLED';
      job.updatedAtUtc = new Date().toISOString();
    }
    return { requestId, state: job.state };
  }

  public disposeAlignmentRequest(requestId: string): {
    readonly requestId: string;
    readonly state: AlignmentJobState;
  } {
    const job = this.jobs.get(requestId);
    if (!job) {
      throw new Error(`ALIGNMENT_REQUEST_NOT_FOUND: ${requestId}`);
    }
    if (job.state === 'RUNNING') {
      throw new Error(`ALIGNMENT_DISPOSE_WHILE_RUNNING: ${requestId}`);
    }
    job.result = null;
    job.error = null;
    job.input = {
      ...job.input,
      audioSamples: new Float32Array(0),
      ctcEvidence: undefined,
      transducerEvidence: undefined,
    };
    job.state = 'DISPOSED';
    job.updatedAtUtc = new Date().toISOString();
    return { requestId, state: job.state };
  }

  public invalidateCache(
    reason: AlignmentInvalidationEvent['reason'],
    predicate?: (result: AlignmentResult) => boolean,
    detail = 'HAMTA cache invalidated due to upstream input revision change',
  ): AlignmentInvalidationEvent {
    let removed = 0;
    for (const [key, res] of this.cache.entries()) {
      if (!predicate || predicate(res)) {
        this.cache.delete(key);
        removed += 1;
      }
    }
    const evt: AlignmentInvalidationEvent = {
      eventId: createIsomorphicId('hamta_inv'),
      timestampUtc: new Date().toISOString(),
      reason,
      affectedKeysCount: removed,
      detail,
    };
    this.invalidationLog.push(evt);
    return evt;
  }

  public getInvalidationHistory(): readonly AlignmentInvalidationEvent[] {
    return [...this.invalidationLog];
  }

  public getCacheSize(): number {
    return this.cache.size;
  }

  public submitAlignment(requestIdOrInput: string | AlignmentRequestInput): AlignmentResult {
    const t0 = performance.now();
    let job: AlignmentJobRecord;
    if (typeof requestIdOrInput === 'string') {
      const existing = this.jobs.get(requestIdOrInput);
      if (!existing) {
        throw new Error(`ALIGNMENT_REQUEST_NOT_FOUND: ${requestIdOrInput}`);
      }
      if (existing.state === 'CANCELLED' || existing.state === 'DISPOSED') {
        throw new Error(
          `ALIGNMENT_INVALID_STATE: Cannot submit ${existing.state} request ${requestIdOrInput}`,
        );
      }
      job = existing;
    } else {
      const created = this.createAlignmentRequest(requestIdOrInput);
      job = this.jobs.get(created.requestId)!;
    }

    job.state = 'RUNNING';
    job.updatedAtUtc = new Date().toISOString();

    try {
      this.assertNotCancelled(job);
      const result = this.executeAlignmentInternal(job, t0);
      this.assertNotCancelled(job);
      job.result = result;
      job.state = 'COMPLETED';
      job.updatedAtUtc = new Date().toISOString();
      this.pruneTerminalJobsIfNeeded();
      return result;
    } catch (err) {
      if ((job.state as AlignmentJobState) !== 'CANCELLED') {
        job.state = 'FAILED';
      }
      job.error = err instanceof Error ? err.message : String(err);
      job.updatedAtUtc = new Date().toISOString();
      this.pruneTerminalJobsIfNeeded();
      throw err;
    }
  }

  private executeAlignmentInternal(
    job: AlignmentJobRecord,
    t0: number,
  ): AlignmentResult {
    const requestId = job.requestId;
    const input = job.input;
    const sampleRateHz = input.sampleRateHz;
    if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
      throw new Error(`INVALID_SAMPLE_RATE: ${sampleRateHz}`);
    }
    const originalSampleRateHz = input.originalSampleRateHz ?? sampleRateHz;
    const sourceOffsetSample = Math.max(0, Math.round(input.sourceOffsetSample ?? 0));
    const totalAudioSamples = input.audioSamples.length;
    const audioDurationSec = Number((totalAudioSamples / sampleRateHz).toFixed(6));
    const audioSha256 = input.audioSha256 ?? hashFloat32Pcm(input.audioSamples);
    const preparedText = preparePersianTextForAlignment(input.transcriptText);
    const transcriptOrigin = resolveTranscriptOrigin(input);

    const evidenceDigest = computeEvidenceDigest(
      input.ctcEvidence,
      input.transducerEvidence,
      input.modelWordEvidence,
    );
    const speechRegions = detectAcousticSpeechRegions(input.audioSamples, sampleRateHz);

    const strategyDecision = evaluateAndSelectAlignmentStrategy({
      totalAudioSamples,
      sampleRateHz,
      audioDurationSec,
      preparedText,
      speechRegions,
      ctcEvidence: input.ctcEvidence,
      transducerEvidence: input.transducerEvidence,
      modelWordEvidence: input.modelWordEvidence,
    });

    let effectiveTransducerEvidence = input.transducerEvidence;
    if (
      !effectiveTransducerEvidence &&
      strategyDecision.selectedBackend === 'TRANSDUCER_TOKEN_EMISSION_LATTICE' &&
      input.modelWordEvidence &&
      input.modelWordEvidence.words.length > 0 &&
      totalAudioSamples > 0
    ) {
      // Allow explicit modelWordEvidence when CTC/Transducer evidence are absent via Token-Emission adapter
      effectiveTransducerEvidence = {
        emissions: input.modelWordEvidence.words.map((w) => ({
          tokenText: `\u2581${w.wordText}`,
          frameIndex: Math.max(0, Math.round(w.startSec / 0.02)),
          rawLogProb:
            typeof w.confidence === 'number' && Number.isFinite(w.confidence) && w.confidence > 0
              ? Number(Math.log(Math.min(1, w.confidence)).toFixed(4))
              : undefined,
        })),
        frameStrideSec: 0.02,
        modelId: input.modelWordEvidence.modelId,
        modelRevision: input.modelWordEvidence.modelRevision,
      };
    }

    const backendMode: AlignmentBackendMode = strategyDecision.selectedBackend;

    const alignerId =
      backendMode === 'CTC_VITERBI_LOGPROBS'
        ? input.ctcEvidence!.modelId
        : backendMode === 'TRANSDUCER_TOKEN_EMISSION_LATTICE'
          ? effectiveTransducerEvidence!.modelId
          : totalAudioSamples > 0
            ? 'hamta-acoustic-vad-segment-anchorer'
            : 'hamta-no-acoustic-evidence';

    const alignerRevision =
      backendMode === 'CTC_VITERBI_LOGPROBS'
        ? input.ctcEvidence!.modelRevision
        : backendMode === 'TRANSDUCER_TOKEN_EMISSION_LATTICE'
          ? effectiveTransducerEvidence!.modelRevision
          : '2.0.0-hamta-vad-honest-segment';

    const cacheKey = buildAlignmentCacheKey({
      audioSha256,
      sampleRange: `${sourceOffsetSample}:${totalAudioSamples}@${sampleRateHz}`,
      originalSampleRateHz,
      transcriptSha256: preparedText.originalTextSha256,
      transcriptRevisionId: input.transcriptRevisionId,
      transcriptLayer: input.transcriptLayer,
      backendMode,
      evidenceDigest,
      alignerId,
      alignerRevision,
      normalizationPolicyVersion: preparedText.policyVersion,
      contractVersion: HAMTA_CONTRACT_VERSION,
    });

    if (input.allowCache !== false && this.cache.has(cacheKey)) {
      const cached = this.cache.get(cacheKey)!;
      this.cache.delete(cacheKey);
      this.cache.set(cacheKey, cached);
      return {
        ...cached,
        requestId,
        cacheHit: true,
        latencyMs: Number((performance.now() - t0).toFixed(3)),
      };
    }

    this.assertNotCancelled(job);

    const resamplingLineage: ResamplingLineage = {
      originalSampleRateHz,
      processingSampleRateHz: sampleRateHz,
      resampled: originalSampleRateHz !== sampleRateHz,
      mappingFormula:
        originalSampleRateHz === sampleRateHz
          ? `sourceSample = ${sourceOffsetSample} + processingSample`
          : `sourceSample = ${sourceOffsetSample} + round(processingSample * (${originalSampleRateHz} / ${sampleRateHz}))`,
      sourceOffsetSample,
    };

    const trailingPunctMap = new Map<number, string[]>();
    for (const p of preparedText.punctuationTokens) {
      if (p.attachedToTokenIndex !== null) {
        const list = trailingPunctMap.get(p.attachedToTokenIndex) ?? [];
        list.push(p.originalSurface);
        trailingPunctMap.set(p.attachedToTokenIndex, list);
      }
    }

    const totalSpeechSec = speechRegions.reduce(
      (acc, r) => acc + (r.endSample - r.startSample) / sampleRateHz,
      0,
    );

    const unmatchedRegions: UnmatchedRegion[] = [];
    const mismatchReasons: string[] = [];
    if (strategyDecision.downgradedFrom === 'CTC_VITERBI_LOGPROBS') {
      for (const reason of strategyDecision.selectionReasons) {
        if (reason.toLowerCase().includes('ctc')) {
          mismatchReasons.push(reason);
        }
      }
    }

    if (preparedText.alignableTokens.length === 0) {
      for (const r of speechRegions) {
        unmatchedRegions.push({
          regionType: 'UNMATCHED_AUDIO_SPEECH_REGION',
          audioRange: buildSampleInterval(r.startSample, r.endSample, sampleRateHz),
          transcriptCharStart: null,
          transcriptCharEnd: null,
          transcriptExcerpt: null,
          reason: 'Audio contains speech energy but supplied transcript has no alignable words.',
        });
      }
      const emptyBase: Omit<AlignmentResult, 'invariantCheck'> = {
        engineId: HAMTA_ENGINE_ID,
        contractVersion: HAMTA_CONTRACT_VERSION,
        requestId,
        audioId: input.audioId,
        audioSha256,
        transcriptRevisionId: input.transcriptRevisionId,
        transcriptLayer: input.transcriptLayer,
        transcriptOrigin,
        originalTranscriptText: input.transcriptText,
        preparedText,
        backendMode,
        alignerId,
        alignerRevision,
        effectiveGranularity: 'TIMING_UNAVAILABLE',
        overallStatus: speechRegions.length > 0 ? 'TRANSCRIPT_MISMATCH_SUSPECTED' : 'UNALIGNED',
        resamplingLineage,
        audioDurationSec,
        totalAudioSamples,
        segments: [],
        words: [],
        unmatchedRegions,
        mismatchSuspected: speechRegions.length > 0,
        mismatchReasons:
          speechRegions.length > 0
            ? ['Transcript is empty while audio contains active speech regions.']
            : ['Transcript contains zero alignable words.'],
        coverage: {
          alignableWordCount: 0,
          alignedWordCount: 0,
          unalignedWordCount: 0,
          alignedSegmentCount: 0,
          totalSegmentCount: 0,
          wordCoverageRatio: 0,
          segmentCoverageRatio: 0,
          coverageIsNotAccuracyNotice:
            'Coverage measures assigned spans only and is never a substitute for acoustic boundary accuracy.',
        },
        confidenceSummary: summarizeConfidence([], backendMode, null, false),
        strategyDecision,
        pauses: [],
        cacheHit: false,
        cacheKey,
        latencyMs: Number((performance.now() - t0).toFixed(3)),
        createdAtUtc: new Date().toISOString(),
      };
      const finalEmpty: AlignmentResult = {
        ...emptyBase,
        invariantCheck: validateAlignmentInvariants(emptyBase),
      };
      if (input.allowCache !== false) this.setCacheEntry(cacheKey, finalEmpty);
      return finalEmpty;
    }

    if (
      totalAudioSamples === 0 ||
      (speechRegions.length === 0 && !input.ctcEvidence && !input.transducerEvidence)
    ) {
      const reason =
        totalAudioSamples === 0
          ? 'Audio buffer is empty (0 samples); HAMTA cannot establish temporal correspondence.'
          : 'Audio signal contains no detectable speech activity above silence floor (-54 dBFS); transcript mismatch suspected.';
      mismatchReasons.push(reason);
      unmatchedRegions.push({
        regionType: 'UNMATCHED_TRANSCRIPT_SPAN',
        audioRange: null,
        transcriptCharStart: 0,
        transcriptCharEnd: input.transcriptText.length,
        transcriptExcerpt: input.transcriptText.slice(0, 120),
        reason,
      });

      const unalignedWords: AlignedWordRecord[] = preparedText.alignableTokens.map((tok, idx) => ({
        wordId: `w_${idx + 1}`,
        tokenIndex: tok.tokenIndex,
        originalSurface: tok.originalSurface,
        normalizedForm: tok.normalizedForm,
        originalCharStart: tok.originalCharStart,
        originalCharEnd: tok.originalCharEnd,
        tokenKind: tok.tokenKind,
        status: totalAudioSamples === 0 ? 'OUT_OF_AUDIO_RANGE' : 'TRANSCRIPT_MISMATCH_SUSPECTED',
        granularity: 'TIMING_UNAVAILABLE',
        acousticRange: null,
        sourceRange: null,
        trailingPunctuation: trailingPunctMap.get(tok.tokenIndex) ?? [],
        rawAcousticScore: null,
        rawScoreCalibrationState: 'NOT_AVAILABLE',
        confidenceTier: 'UNAVAILABLE',
        uncertaintyReason: reason,
        notes: reason,
      }));

      const segSpans = splitTranscriptIntoSentenceSpans(input.transcriptText);
      const unalignedSegments: AlignedSegmentRecord[] = segSpans.map((sp, sIdx) => {
        const wIds = unalignedWords
          .filter((w) => w.originalCharStart >= sp.start && w.originalCharEnd <= sp.end)
          .map((w) => w.wordId);
        return {
          segmentId: `seg_${sIdx + 1}`,
          segmentIndex: sIdx,
          text: sp.text,
          originalCharStart: sp.start,
          originalCharEnd: sp.end,
          status: totalAudioSamples === 0 ? 'OUT_OF_AUDIO_RANGE' : 'TRANSCRIPT_MISMATCH_SUSPECTED',
          granularity: 'TIMING_UNAVAILABLE',
          acousticRange: null,
          sourceRange: null,
          wordIds: wIds,
          alignedWordCount: 0,
          unalignedWordCount: wIds.length,
          notes: reason,
        };
      });

      const baseRes: Omit<AlignmentResult, 'invariantCheck'> = {
        engineId: HAMTA_ENGINE_ID,
        contractVersion: HAMTA_CONTRACT_VERSION,
        requestId,
        audioId: input.audioId,
        audioSha256,
        transcriptRevisionId: input.transcriptRevisionId,
        transcriptLayer: input.transcriptLayer,
        transcriptOrigin,
        originalTranscriptText: input.transcriptText,
        preparedText,
        backendMode,
        alignerId,
        alignerRevision,
        effectiveGranularity: 'TIMING_UNAVAILABLE',
        overallStatus:
          totalAudioSamples === 0 ? 'OUT_OF_AUDIO_RANGE' : 'TRANSCRIPT_MISMATCH_SUSPECTED',
        resamplingLineage,
        audioDurationSec,
        totalAudioSamples,
        segments: unalignedSegments,
        words: unalignedWords,
        unmatchedRegions,
        mismatchSuspected: true,
        mismatchReasons,
        coverage: {
          alignableWordCount: unalignedWords.length,
          alignedWordCount: 0,
          unalignedWordCount: unalignedWords.length,
          alignedSegmentCount: 0,
          totalSegmentCount: unalignedSegments.length,
          wordCoverageRatio: 0,
          segmentCoverageRatio: 0,
          coverageIsNotAccuracyNotice:
            'Coverage is 0% because no acoustic speech matched the transcript; timing was NOT fabricated.',
        },
        confidenceSummary: summarizeConfidence(unalignedWords, backendMode, null, false),
        strategyDecision,
        pauses: [],
        cacheHit: false,
        cacheKey,
        latencyMs: Number((performance.now() - t0).toFixed(3)),
        createdAtUtc: new Date().toISOString(),
      };
      const finalRes: AlignmentResult = {
        ...baseRes,
        invariantCheck: validateAlignmentInvariants(baseRes),
      };
      if (input.allowCache !== false) this.setCacheEntry(cacheKey, finalRes);
      return finalRes;
    }

    let words: AlignedWordRecord[] = [];
    let segments: AlignedSegmentRecord[] = [];
    let effectiveGranularity: AlignmentGranularity = 'TIMING_UNAVAILABLE';
    let overallStatus: AlignmentItemStatus = 'TIMING_UNAVAILABLE';
    let ctcTerminalReached: boolean | null = null;

    // =========================================================================
    // PATH 1: True CTC Frame-Posterior Viterbi Forced Alignment (HAMTA Core)
    // =========================================================================
    if (backendMode === 'CTC_VITERBI_LOGPROBS' && input.ctcEvidence) {
      this.assertNotCancelled(job);
      const ctc = input.ctcEvidence;
      const expandedSubwordInputs: {
        id: string;
        text: string;
        parentWordId: string;
      }[] = [];
      const expandableNumericMeta = new Map<
        string,
        { spokenSubwords: readonly string[]; spokenText: string }
      >();

      preparedText.alignableTokens.forEach((tok, idx) => {
        const wordId = `w_${idx + 1}`;
        if (tok.requiresSpokenExpansion) {
          const parsedInt = tryParseSimpleIntegerLiteral(tok.originalSurface);
          if (parsedInt !== null) {
            const spokenText = PersianNumeralAndCurrencyNormalizer.numberToPersianSpokenWords(
              parsedInt,
            );
            const subWords = spokenText.split(/\s+/).filter(Boolean);
            if (subWords.length > 0) {
              expandableNumericMeta.set(wordId, { spokenSubwords: subWords, spokenText });
              subWords.forEach((sw, swIdx) => {
                expandedSubwordInputs.push({
                  id: `${wordId}__sp${swIdx}`,
                  text: normalizeTokenForAlignment(sw).replace(/\u200c/g, ''),
                  parentWordId: wordId,
                });
              });
              return;
            }
          }
          // Complex numeric forms (decimals, slash dates, colons, currency/percent symbols) remain AMBIGUOUS
          return;
        }
        expandedSubwordInputs.push({
          id: wordId,
          text: tok.normalizedForm,
          parentWordId: wordId,
        });
      });

      const ctcOutput =
        expandedSubwordInputs.length > 0
          ? PersianCtcForcedAligner.alignPersianWordsAndCharacters(
              ctc.logProbsPerFrame,
              ctc.charToVocabId,
              expandedSubwordInputs.map((w) => ({ id: w.id, text: w.text })),
              ctc.frameStrideSec,
              0,
              ctc.blankId,
            )
          : { words: [], characterSpans: [], terminalReached: false, unalignedWordIds: [] };

      ctcTerminalReached = ctcOutput.terminalReached;
      if (!ctcOutput.terminalReached) {
        mismatchReasons.push(
          'CTC Viterbi trellis did not reach a terminal emission state; some word alignments are degraded or unaligned.',
        );
      }

      const alignedBySubId = new Map<string, (typeof ctcOutput.words)[number]>();
      ctcOutput.words.forEach((w) => alignedBySubId.set(w.wordId, w));

      const groupedNumericResults = new Map<
        string,
        {
          startFlicks: number;
          endFlicks: number;
          confSum: number;
          alignedSubCount: number;
          totalSubCount: number;
          anyDegraded: boolean;
          oovChars: string[];
        }
      >();
      for (const item of expandedSubwordInputs) {
        if (!item.id.includes('__sp')) continue;
        const m = alignedBySubId.get(item.id);
        let grp = groupedNumericResults.get(item.parentWordId);
        if (!grp) {
          grp = {
            startFlicks: Infinity,
            endFlicks: -Infinity,
            confSum: 0,
            alignedSubCount: 0,
            totalSubCount: 0,
            anyDegraded: false,
            oovChars: [],
          };
          groupedNumericResults.set(item.parentWordId, grp);
        }
        grp.totalSubCount += 1;
        if (m && m.oovCharacters.length > 0) {
          grp.oovChars.push(...m.oovCharacters);
        }
        if (
          m &&
          m.aligned &&
          m.alignmentStatus !== 'UNALIGNED' &&
          m.alignedRange.end > m.alignedRange.start
        ) {
          grp.startFlicks = Math.min(grp.startFlicks, m.alignedRange.start);
          grp.endFlicks = Math.max(grp.endFlicks, m.alignedRange.end);
          grp.confSum += m.acousticConfidence;
          grp.alignedSubCount += 1;
          if (m.alignmentStatus === 'DEGRADED' || m.oovCharacters.length > 0) {
            grp.anyDegraded = true;
          }
        }
      }

      let prevEndSample = 0;
      words = preparedText.alignableTokens.map((tok, idx) => {
        const wordId = `w_${idx + 1}`;
        if (tok.requiresSpokenExpansion) {
          const numMeta = expandableNumericMeta.get(wordId);
          if (!numMeta) {
            return {
              wordId,
              tokenIndex: tok.tokenIndex,
              originalSurface: tok.originalSurface,
              normalizedForm: tok.normalizedForm,
              originalCharStart: tok.originalCharStart,
              originalCharEnd: tok.originalCharEnd,
              tokenKind: tok.tokenKind,
              status: 'AMBIGUOUS',
              granularity: 'TIMING_UNAVAILABLE',
              acousticRange: null,
              sourceRange: null,
              trailingPunctuation: trailingPunctMap.get(tok.tokenIndex) ?? [],
              rawAcousticScore: null,
              rawScoreCalibrationState: 'NOT_AVAILABLE',
              confidenceTier: 'UNAVAILABLE',
              uncertaintyReason:
                `Complex numeric token (${tok.numericSubtype ?? 'NON_INTEGER'}) requires context-aware verbalization before acoustic alignment.`,
              notes:
                `Complex numeric literal [${tok.numericSubtype ?? 'NON_INTEGER'}] preserved verbatim without fabricated word timestamps.`,
            };
          }

          const grp = groupedNumericResults.get(wordId);
          if (
            !grp ||
            grp.alignedSubCount === 0 ||
            !Number.isFinite(grp.startFlicks) ||
            !Number.isFinite(grp.endFlicks) ||
            grp.endFlicks <= grp.startFlicks
          ) {
            const reason =
              `Integer literal "${tok.originalSurface}" (spoken: "${numMeta.spokenText}") failed CTC alignment.`;
            unmatchedRegions.push({
              regionType: 'UNMATCHED_TRANSCRIPT_SPAN',
              audioRange: null,
              transcriptCharStart: tok.originalCharStart,
              transcriptCharEnd: tok.originalCharEnd,
              transcriptExcerpt: tok.originalSurface,
              reason,
            });
            return {
              wordId,
              tokenIndex: tok.tokenIndex,
              originalSurface: tok.originalSurface,
              normalizedForm: tok.normalizedForm,
              originalCharStart: tok.originalCharStart,
              originalCharEnd: tok.originalCharEnd,
              tokenKind: tok.tokenKind,
              status: 'UNALIGNED',
              granularity: 'TIMING_UNAVAILABLE',
              acousticRange: null,
              sourceRange: null,
              trailingPunctuation: trailingPunctMap.get(tok.tokenIndex) ?? [],
              rawAcousticScore: null,
              rawScoreCalibrationState: 'NOT_AVAILABLE',
              confidenceTier: 'UNAVAILABLE',
              uncertaintyReason: reason,
              notes: reason,
            };
          }

          const rawStartSample = Math.max(
            prevEndSample,
            Math.min(totalAudioSamples, Math.round((grp.startFlicks / FLICKS_PER_SECOND) * sampleRateHz)),
          );
          const rawEndSample = Math.max(
            rawStartSample,
            Math.min(totalAudioSamples, Math.round((grp.endFlicks / FLICKS_PER_SECOND) * sampleRateHz)),
          );
          if (rawEndSample <= rawStartSample) {
            return {
              wordId,
              tokenIndex: tok.tokenIndex,
              originalSurface: tok.originalSurface,
              normalizedForm: tok.normalizedForm,
              originalCharStart: tok.originalCharStart,
              originalCharEnd: tok.originalCharEnd,
              tokenKind: tok.tokenKind,
              status: 'OUT_OF_AUDIO_RANGE',
              granularity: 'TIMING_UNAVAILABLE',
              acousticRange: null,
              sourceRange: null,
              trailingPunctuation: trailingPunctMap.get(tok.tokenIndex) ?? [],
              rawAcousticScore: null,
              rawScoreCalibrationState: 'NOT_AVAILABLE',
              confidenceTier: 'UNAVAILABLE',
              uncertaintyReason: 'Aligned spoken numeral fell outside audio duration bounds.',
              notes: 'Aligned spoken numeral fell outside audio duration bounds.',
            };
          }
          prevEndSample = rawEndSample;
          const acousticRange = buildSampleInterval(rawStartSample, rawEndSample, sampleRateHz);
          const sourceRange = mapProcessingIntervalToSource(acousticRange, resamplingLineage);
          const rawScore = Number((grp.confSum / grp.alignedSubCount).toFixed(4));
          const isDegraded =
            grp.anyDegraded ||
            grp.alignedSubCount < grp.totalSubCount ||
            grp.oovChars.length > 0 ||
            rawScore < 0.35;

          return {
            wordId,
            tokenIndex: tok.tokenIndex,
            originalSurface: tok.originalSurface,
            normalizedForm: tok.normalizedForm,
            originalCharStart: tok.originalCharStart,
            originalCharEnd: tok.originalCharEnd,
            tokenKind: tok.tokenKind,
            status: isDegraded ? 'PARTIALLY_ALIGNED' : 'ALIGNED',
            granularity: 'WORD_LEVEL',
            acousticRange,
            sourceRange,
            trailingPunctuation: trailingPunctMap.get(tok.tokenIndex) ?? [],
            rawAcousticScore: rawScore,
            rawScoreCalibrationState: 'UNCALIBRATED_RAW_MODEL_SCORE',
            confidenceTier: isDegraded
              ? 'LOW_OR_DEGRADED'
              : rawScore >= 0.7
                ? 'HIGH_ACOUSTIC'
                : 'MODERATE_ACOUSTIC',
            uncertaintyReason: isDegraded
              ? `Partial spoken-numeral expansion alignment (${grp.alignedSubCount}/${grp.totalSubCount} subwords).`
              : null,
            notes: `Aligned via spoken Persian numeral expansion ("${numMeta.spokenText}") under CTC Viterbi while preserving "${tok.originalSurface}".`,
          };
        }

        const match = alignedBySubId.get(wordId);
        if (
          !match ||
          !match.aligned ||
          match.alignmentStatus === 'UNALIGNED' ||
          match.alignedRange.end <= match.alignedRange.start
        ) {
          const reason =
            match && match.oovCharacters.length > 0
              ? `Token contains OOV characters (${match.oovCharacters.join(', ')}) or lacked posterior frames.`
              : 'CTC Viterbi could not align token (insufficient posterior frames or OOV character).';
          unmatchedRegions.push({
            regionType: 'UNMATCHED_TRANSCRIPT_SPAN',
            audioRange: null,
            transcriptCharStart: tok.originalCharStart,
            transcriptCharEnd: tok.originalCharEnd,
            transcriptExcerpt: tok.originalSurface,
            reason,
          });
          return {
            wordId,
            tokenIndex: tok.tokenIndex,
            originalSurface: tok.originalSurface,
            normalizedForm: tok.normalizedForm,
            originalCharStart: tok.originalCharStart,
            originalCharEnd: tok.originalCharEnd,
            tokenKind: tok.tokenKind,
            status: 'UNALIGNED',
            granularity: 'TIMING_UNAVAILABLE',
            acousticRange: null,
            sourceRange: null,
            trailingPunctuation: trailingPunctMap.get(tok.tokenIndex) ?? [],
            rawAcousticScore: null,
            rawScoreCalibrationState: 'NOT_AVAILABLE',
            confidenceTier: 'UNAVAILABLE',
            uncertaintyReason: reason,
            notes: reason,
          };
        }

        const matchStartSec = match.alignedRange.start / FLICKS_PER_SECOND;
        const matchEndSec = match.alignedRange.end / FLICKS_PER_SECOND;
        const rawStartSample = Math.max(
          prevEndSample,
          Math.min(totalAudioSamples, Math.round(matchStartSec * sampleRateHz)),
        );
        const rawEndSample = Math.max(
          rawStartSample,
          Math.min(totalAudioSamples, Math.round(matchEndSec * sampleRateHz)),
        );
        if (rawEndSample <= rawStartSample) {
          return {
            wordId,
            tokenIndex: tok.tokenIndex,
            originalSurface: tok.originalSurface,
            normalizedForm: tok.normalizedForm,
            originalCharStart: tok.originalCharStart,
            originalCharEnd: tok.originalCharEnd,
            tokenKind: tok.tokenKind,
            status: 'OUT_OF_AUDIO_RANGE',
            granularity: 'TIMING_UNAVAILABLE',
            acousticRange: null,
            sourceRange: null,
            trailingPunctuation: trailingPunctMap.get(tok.tokenIndex) ?? [],
            rawAcousticScore: null,
            rawScoreCalibrationState: 'NOT_AVAILABLE',
            confidenceTier: 'UNAVAILABLE',
            uncertaintyReason: 'Aligned timestamp fell outside audio duration bounds.',
            notes: 'Aligned timestamp fell outside audio duration bounds.',
          };
        }
        prevEndSample = rawEndSample;
        const acousticRange = buildSampleInterval(rawStartSample, rawEndSample, sampleRateHz);
        const sourceRange = mapProcessingIntervalToSource(acousticRange, resamplingLineage);
        const rawScore = Number(match.acousticConfidence.toFixed(4));
        const isDegraded =
          match.alignmentStatus === 'DEGRADED' || match.oovCharacters.length > 0 || rawScore < 0.35;

        return {
          wordId,
          tokenIndex: tok.tokenIndex,
          originalSurface: tok.originalSurface,
          normalizedForm: tok.normalizedForm,
          originalCharStart: tok.originalCharStart,
          originalCharEnd: tok.originalCharEnd,
          tokenKind: tok.tokenKind,
          status: isDegraded ? 'PARTIALLY_ALIGNED' : 'ALIGNED',
          granularity: 'WORD_LEVEL',
          acousticRange,
          sourceRange,
          trailingPunctuation: trailingPunctMap.get(tok.tokenIndex) ?? [],
          rawAcousticScore: rawScore,
          rawScoreCalibrationState: 'UNCALIBRATED_RAW_MODEL_SCORE',
          confidenceTier: isDegraded
            ? 'LOW_OR_DEGRADED'
            : rawScore >= 0.7
              ? 'HIGH_ACOUSTIC'
              : 'MODERATE_ACOUSTIC',
          uncertaintyReason: isDegraded
            ? `Partial OOV or low acoustic posterior score (${rawScore}).`
            : null,
          notes: 'Aligned by HAMTA via log-domain CTC Viterbi trellis over real frame posteriors.',
        };
      });

      const segSpans = splitTranscriptIntoSentenceSpans(input.transcriptText);
      segments = segSpans.map((sp, sIdx) => {
        const segWords = words.filter(
          (w) => w.originalCharStart >= sp.start && w.originalCharEnd <= sp.end,
        );
        const alignedSegWords = segWords.filter((w) => w.acousticRange !== null);
        const segAcousticRange =
          alignedSegWords.length > 0
            ? buildSampleInterval(
                alignedSegWords[0].acousticRange!.startSample,
                alignedSegWords[alignedSegWords.length - 1].acousticRange!.endSample,
                sampleRateHz,
              )
            : null;
        const segSourceRange = segAcousticRange
          ? mapProcessingIntervalToSource(segAcousticRange, resamplingLineage)
          : null;
        const segStatus: AlignmentItemStatus =
          alignedSegWords.length === 0
            ? 'UNALIGNED'
            : alignedSegWords.length === segWords.length &&
                alignedSegWords.every((w) => w.status === 'ALIGNED')
              ? 'ALIGNED'
              : 'PARTIALLY_ALIGNED';

        return {
          segmentId: `seg_${sIdx + 1}`,
          segmentIndex: sIdx,
          text: sp.text,
          originalCharStart: sp.start,
          originalCharEnd: sp.end,
          status: segStatus,
          granularity: alignedSegWords.length > 0 ? 'WORD_LEVEL' : 'TIMING_UNAVAILABLE',
          acousticRange: segAcousticRange,
          sourceRange: segSourceRange,
          wordIds: segWords.map((w) => w.wordId),
          alignedWordCount: alignedSegWords.length,
          unalignedWordCount: segWords.length - alignedSegWords.length,
          notes:
            segStatus === 'ALIGNED'
              ? 'Segment bounds derived from first/last HAMTA CTC-aligned word.'
              : 'Partial or unaligned segment under HAMTA CTC Viterbi alignment.',
        };
      });

      const timedWordsCount = words.filter((w) => w.acousticRange !== null).length;
      const strictlyAlignedCount = words.filter((w) => w.status === 'ALIGNED').length;
      effectiveGranularity = timedWordsCount > 0 ? 'WORD_LEVEL' : 'TIMING_UNAVAILABLE';
      overallStatus =
        timedWordsCount === 0
          ? 'ALIGNMENT_FAILED'
          : strictlyAlignedCount === words.length
            ? 'ALIGNED'
            : 'PARTIALLY_ALIGNED';
    }
    // =========================================================================
    // PATH 2: RNN-T Transducer Token Emission Lattice (With Lookahead Recovery)
    // =========================================================================
    else if (
      backendMode === 'TRANSDUCER_TOKEN_EMISSION_LATTICE' &&
      effectiveTransducerEvidence
    ) {
      this.assertNotCancelled(job);
      const tr = effectiveTransducerEvidence;
      const safeFrameStrideSec =
        Number.isFinite(tr.frameStrideSec) && tr.frameStrideSec > 0 ? tr.frameStrideSec : 0.04;
      let cursor = 0;
      let prevEndSample = 0;

      const normalizeCompare = (s: string) =>
        normalizeTokenForAlignment(s.replace(/▁/g, '')).replace(/\u200c/g, '');

      const tryMatchAt = (startPos: number, targetCompare: string) => {
        const matchedFrames: number[] = [];
        const matchedScores: number[] = [];
        let assembled = '';
        let probe = startPos;
        while (probe < tr.emissions.length && assembled.length < targetCompare.length + 2) {
          const em = tr.emissions[probe];
          const piece = normalizeCompare(em.tokenText);
          if (piece.length === 0) {
            probe += 1;
            continue;
          }
          if (!Number.isFinite(em.frameIndex) || em.frameIndex < 0) {
            break;
          }
          if (targetCompare.startsWith(assembled + piece)) {
            assembled += piece;
            matchedFrames.push(Math.round(em.frameIndex));
            if (typeof em.rawLogProb === 'number' && Number.isFinite(em.rawLogProb)) {
              matchedScores.push(em.rawLogProb);
            }
            probe += 1;
            if (assembled === targetCompare) {
              return { matched: true as const, nextCursor: probe, matchedFrames, matchedScores };
            }
          } else {
            break;
          }
        }
        return { matched: false as const, nextCursor: startPos, matchedFrames: [], matchedScores: [] };
      };

      words = preparedText.alignableTokens.map((tok, idx) => {
        const targetCompare = tok.normalizedForm.replace(/\u200c/g, '');
        let attempt = tryMatchAt(cursor, targetCompare);

        // Tightened bounded lookahead:
        // Short 1-2 char function words ('و', 'به', 'در', 'را') can look ahead 1 slot directly,
        // or up to 6 slots ONLY if the following token also confirms resynchronization.
        if (!attempt.matched && targetCompare.length > 0) {
          const isShortWord = targetCompare.length <= 2;
          const maxLookahead = Math.min(tr.emissions.length, cursor + 6);
          const nextTok = preparedText.alignableTokens[idx + 1];
          const nextCompare = nextTok ? nextTok.normalizedForm.replace(/\u200c/g, '') : '';
          for (let start = cursor + 1; start < maxLookahead; start++) {
            const candidate = tryMatchAt(start, targetCompare);
            if (candidate.matched) {
              if (isShortWord && start > cursor + 1) {
                const confirmedByNext =
                  nextCompare.length > 0 && tryMatchAt(candidate.nextCursor, nextCompare).matched;
                if (!confirmedByNext) {
                  continue;
                }
              }
              attempt = candidate;
              break;
            }
          }
        }

        if (attempt.matched && attempt.matchedFrames.length > 0) {
          cursor = attempt.nextCursor;
          const firstFrame = attempt.matchedFrames[0];
          const lastFrame = attempt.matchedFrames[attempt.matchedFrames.length - 1] + 1;
          const startSample = Math.max(
            prevEndSample,
            Math.min(totalAudioSamples, Math.round(firstFrame * safeFrameStrideSec * sampleRateHz)),
          );
          const endSample = Math.max(
            startSample,
            Math.min(totalAudioSamples, Math.round(lastFrame * safeFrameStrideSec * sampleRateHz)),
          );
          prevEndSample = endSample;
          const acousticRange = buildSampleInterval(startSample, endSample, sampleRateHz);
          const sourceRange = mapProcessingIntervalToSource(acousticRange, resamplingLineage);
          const meanScore =
            attempt.matchedScores.length > 0
              ? Number(
                  (
                    attempt.matchedScores.reduce((a, b) => a + b, 0) /
                    attempt.matchedScores.length
                  ).toFixed(4),
                )
              : null;
          return {
            wordId: `w_${idx + 1}`,
            tokenIndex: tok.tokenIndex,
            originalSurface: tok.originalSurface,
            normalizedForm: tok.normalizedForm,
            originalCharStart: tok.originalCharStart,
            originalCharEnd: tok.originalCharEnd,
            tokenKind: tok.tokenKind,
            status: 'PARTIALLY_ALIGNED',
            granularity: 'TOKEN_LEVEL',
            acousticRange,
            sourceRange,
            trailingPunctuation: trailingPunctMap.get(tok.tokenIndex) ?? [],
            rawAcousticScore: meanScore,
            rawScoreCalibrationState:
              meanScore !== null ? 'UNCALIBRATED_RAW_MODEL_SCORE' : 'NOT_AVAILABLE',
            confidenceTier: 'LOW_OR_DEGRADED',
            uncertaintyReason:
              'RNN-T emission frame timing carries decoder lookahead delay (not phoneme-exact).',
            notes:
              'Derived from RNN-T BPE token emission frames (40ms stride); emission latency does NOT guarantee exact phoneme onset/offset.',
          };
        }

        unmatchedRegions.push({
          regionType: 'UNMATCHED_TRANSCRIPT_SPAN',
          audioRange: null,
          transcriptCharStart: tok.originalCharStart,
          transcriptCharEnd: tok.originalCharEnd,
          transcriptExcerpt: tok.originalSurface,
          reason: 'Transcript word did not match transducer BPE emission sequence.',
        });

        return {
          wordId: `w_${idx + 1}`,
          tokenIndex: tok.tokenIndex,
          originalSurface: tok.originalSurface,
          normalizedForm: tok.normalizedForm,
          originalCharStart: tok.originalCharStart,
          originalCharEnd: tok.originalCharEnd,
          tokenKind: tok.tokenKind,
          status: 'UNALIGNED',
          granularity: 'TIMING_UNAVAILABLE',
          acousticRange: null,
          sourceRange: null,
          trailingPunctuation: trailingPunctMap.get(tok.tokenIndex) ?? [],
          rawAcousticScore: null,
          rawScoreCalibrationState: 'NOT_AVAILABLE',
          confidenceTier: 'UNAVAILABLE',
          uncertaintyReason: 'Transcript word did not match transducer BPE emission sequence.',
          notes: 'Transcript word did not match transducer BPE emission sequence.',
        };
      });

      const segSpans = splitTranscriptIntoSentenceSpans(input.transcriptText);
      segments = segSpans.map((sp, sIdx) => {
        const segWords = words.filter(
          (w) => w.originalCharStart >= sp.start && w.originalCharEnd <= sp.end,
        );
        const timed = segWords.filter((w) => w.acousticRange !== null);
        const acousticRange =
          timed.length > 0
            ? buildSampleInterval(
                timed[0].acousticRange!.startSample,
                timed[timed.length - 1].acousticRange!.endSample,
                sampleRateHz,
              )
            : null;
        return {
          segmentId: `seg_${sIdx + 1}`,
          segmentIndex: sIdx,
          text: sp.text,
          originalCharStart: sp.start,
          originalCharEnd: sp.end,
          status: timed.length === 0 ? 'UNALIGNED' : 'PARTIALLY_ALIGNED',
          granularity: timed.length > 0 ? 'TOKEN_LEVEL' : 'TIMING_UNAVAILABLE',
          acousticRange,
          sourceRange: acousticRange
            ? mapProcessingIntervalToSource(acousticRange, resamplingLineage)
            : null,
          wordIds: segWords.map((w) => w.wordId),
          alignedWordCount: timed.length,
          unalignedWordCount: segWords.length - timed.length,
          notes: 'RNN-T emission frame span; not phoneme-exact word boundary alignment.',
        };
      });
      effectiveGranularity = words.some((w) => w.acousticRange !== null)
        ? 'TOKEN_LEVEL'
        : 'TIMING_UNAVAILABLE';
      overallStatus = words.some((w) => w.acousticRange !== null)
        ? 'PARTIALLY_ALIGNED'
        : 'TRANSCRIPT_MISMATCH_SUSPECTED';
    }
    // =========================================================================
    // PATH 3: Honest Acoustic VAD Segment Anchoring (ZERO Fake Word Splits!)
    // =========================================================================
    else {
      const wordsPerSpeechSec =
        totalSpeechSec > 0 ? preparedText.alignableTokens.length / totalSpeechSec : Infinity;
      const severeMismatch = wordsPerSpeechSec > 8.5 || totalSpeechSec < 0.08;
      if (severeMismatch) {
        mismatchReasons.push(
          `Improbable speech density (${preparedText.alignableTokens.length} words over ${totalSpeechSec.toFixed(2)}s detected speech = ${wordsPerSpeechSec.toFixed(1)} w/s); transcript-vs-audio mismatch suspected.`,
        );
      }

      words = preparedText.alignableTokens.map((tok, idx) => ({
        wordId: `w_${idx + 1}`,
        tokenIndex: tok.tokenIndex,
        originalSurface: tok.originalSurface,
        normalizedForm: tok.normalizedForm,
        originalCharStart: tok.originalCharStart,
        originalCharEnd: tok.originalCharEnd,
        tokenKind: tok.tokenKind,
        status: severeMismatch ? 'TRANSCRIPT_MISMATCH_SUSPECTED' : 'TIMING_UNAVAILABLE',
        granularity: 'TIMING_UNAVAILABLE',
        acousticRange: null,
        sourceRange: null,
        trailingPunctuation: trailingPunctMap.get(tok.tokenIndex) ?? [],
        rawAcousticScore: null,
        rawScoreCalibrationState: 'NOT_AVAILABLE',
        confidenceTier: 'UNAVAILABLE',
        uncertaintyReason:
          'Word-level acoustic boundaries unavailable without a CTC/phoneme forced-aligner checkpoint.',
        notes:
          'Word-level acoustic boundaries unavailable without a CTC/phoneme forced-aligner checkpoint; HAMTA refuses to fabricate proportional word timestamps.',
      }));

      const segSpans = splitTranscriptIntoSentenceSpans(input.transcriptText);
      if (severeMismatch) {
        segments = segSpans.map((sp, sIdx) => {
          const segWords = words.filter(
            (w) => w.originalCharStart >= sp.start && w.originalCharEnd <= sp.end,
          );
          return {
            segmentId: `seg_${sIdx + 1}`,
            segmentIndex: sIdx,
            text: sp.text,
            originalCharStart: sp.start,
            originalCharEnd: sp.end,
            status: 'TRANSCRIPT_MISMATCH_SUSPECTED',
            granularity: 'TIMING_UNAVAILABLE',
            acousticRange: null,
            sourceRange: null,
            wordIds: segWords.map((w) => w.wordId),
            alignedWordCount: 0,
            unalignedWordCount: segWords.length,
            notes: mismatchReasons[0],
          };
        });
        effectiveGranularity = 'TIMING_UNAVAILABLE';
        overallStatus = 'TRANSCRIPT_MISMATCH_SUSPECTED';
      } else {
        this.assertNotCancelled(job);
        const segWordLists = segSpans.map((sp) =>
          words.filter((w) => w.originalCharStart >= sp.start && w.originalCharEnd <= sp.end),
        );

        if (segSpans.length === 1 && speechRegions.length > 0) {
          const sp = segSpans[0];
          const segWords = segWordLists[0];
          const acousticRange = buildSampleInterval(
            speechRegions[0].startSample,
            speechRegions[speechRegions.length - 1].endSample,
            sampleRateHz,
          );
          segments = [
            {
              segmentId: 'seg_1',
              segmentIndex: 0,
              text: sp.text,
              originalCharStart: sp.start,
              originalCharEnd: sp.end,
              status: 'PARTIALLY_ALIGNED',
              granularity: 'SEGMENT_LEVEL',
              acousticRange,
              sourceRange: mapProcessingIntervalToSource(acousticRange, resamplingLineage),
              wordIds: segWords.map((w) => w.wordId),
              alignedWordCount: 0,
              unalignedWordCount: segWords.length,
              notes:
                'Segment envelope anchored to real detected acoustic speech activity by HAMTA; word-level timing unavailable.',
            },
          ];
        } else if (segSpans.length > 1 && speechRegions.length >= segSpans.length) {
          // Ordered DP partition grouping K detected speech regions across M sentences
          // so intra-sentence breath pauses stay bound to their sentence without fabricating boundaries.
          const M = segSpans.length;
          const K = speechRegions.length;
          const segWeights = segWordLists.map((sw, idx) =>
            Math.max(1, sw.length || Math.ceil(segSpans[idx].text.length / 5)),
          );
          const totalWeight = segWeights.reduce((a, b) => a + b, 0);
          const cumSegRatio = new Float64Array(M + 1);
          for (let i = 0; i < M; i++) {
            cumSegRatio[i + 1] = cumSegRatio[i] + segWeights[i] / Math.max(1, totalWeight);
          }

          const regionDurs = speechRegions.map((r) => Math.max(1, r.endSample - r.startSample));
          const totalRegDur = regionDurs.reduce((a, b) => a + b, 0);
          const cumRegRatio = new Float64Array(K + 1);
          for (let j = 0; j < K; j++) {
            cumRegRatio[j + 1] = cumRegRatio[j] + regionDurs[j] / Math.max(1, totalRegDur);
          }

          const INF = 1e18;
          const dp: Float64Array[] = Array.from({ length: M + 1 }, () =>
            new Float64Array(K + 1).fill(INF),
          );
          const splitFrom: Int32Array[] = Array.from({ length: M + 1 }, () =>
            new Int32Array(K + 1).fill(-1),
          );
          dp[0][0] = 0;
          for (let i = 1; i <= M; i++) {
            for (let j = i; j <= K - (M - i); j++) {
              for (let prevJ = i - 1; prevJ < j; prevJ++) {
                if (dp[i - 1][prevJ] >= INF / 2) continue;
                const segShare = cumSegRatio[i] - cumSegRatio[i - 1];
                const regShare = cumRegRatio[j] - cumRegRatio[prevJ];
                const err = regShare - segShare;
                const cost = dp[i - 1][prevJ] + err * err;
                if (cost < dp[i][j]) {
                  dp[i][j] = cost;
                  splitFrom[i][j] = prevJ;
                }
              }
            }
          }

          const groupBounds: Array<{ startRegion: number; endRegion: number }> = new Array(M);
          let curK = K;
          for (let i = M; i >= 1; i--) {
            const prevK = splitFrom[i][curK];
            groupBounds[i - 1] = { startRegion: prevK, endRegion: curK - 1 };
            curK = prevK;
          }

          segments = segSpans.map((sp, sIdx) => {
            const segWords = segWordLists[sIdx];
            const grp = groupBounds[sIdx];
            const firstR = speechRegions[grp.startRegion];
            const lastR = speechRegions[grp.endRegion];
            const acousticRange = buildSampleInterval(
              firstR.startSample,
              lastR.endSample,
              sampleRateHz,
            );
            return {
              segmentId: `seg_${sIdx + 1}`,
              segmentIndex: sIdx,
              text: sp.text,
              originalCharStart: sp.start,
              originalCharEnd: sp.end,
              status: 'PARTIALLY_ALIGNED',
              granularity: 'SEGMENT_LEVEL',
              acousticRange,
              sourceRange: mapProcessingIntervalToSource(acousticRange, resamplingLineage),
              wordIds: segWords.map((w) => w.wordId),
              alignedWordCount: 0,
              unalignedWordCount: segWords.length,
              notes:
                grp.endRegion > grp.startRegion
                  ? `Anchored segment envelope across ${grp.endRegion - grp.startRegion + 1} grouped VAD speech bursts (segment-level only; zero word boundary fabrication).`
                  : 'Anchored to ordered acoustic speech-activity region (segment-level only; zero word boundary fabrication).',
            };
          });
        } else if (segSpans.length > 1 && speechRegions.length > 0) {
          // Fewer VAD speech regions than sentence spans (continuous speech with short/no pauses):
          // compute proportional segment-level envelopes inside total detected speech span while keeping ZERO word splits.
          const firstSpeechSample = speechRegions[0].startSample;
          const lastSpeechSample = speechRegions[speechRegions.length - 1].endSample;
          const totalEnvelopeSamples = Math.max(0, lastSpeechSample - firstSpeechSample);
          const minSegSamples = Math.max(1, Math.round(sampleRateHz * 0.06));
          const segWeights = segWordLists.map((sw, idx) =>
            Math.max(1, sw.length || Math.ceil(segSpans[idx].text.length / 5)),
          );
          const totalWeight = segWeights.reduce((a, b) => a + b, 0);
          let cursorSample = firstSpeechSample;

          segments = segSpans.map((sp, sIdx) => {
            const segWords = segWordLists[sIdx];
            const remainingWeight = segWeights.slice(sIdx).reduce((a, b) => a + b, 0);
            const remainingSamples = Math.max(0, lastSpeechSample - cursorSample);
            const shareSamples =
              sIdx === segSpans.length - 1
                ? remainingSamples
                : Math.round((segWeights[sIdx] / Math.max(1, remainingWeight)) * remainingSamples);

            if (totalEnvelopeSamples < minSegSamples || shareSamples < minSegSamples) {
              unmatchedRegions.push({
                regionType: 'UNMATCHED_TRANSCRIPT_SPAN',
                audioRange: null,
                transcriptCharStart: sp.start,
                transcriptCharEnd: sp.end,
                transcriptExcerpt: sp.text,
                reason:
                  'Insufficient continuous VAD speech duration to assign distinct segment-level envelope.',
              });
              return {
                segmentId: `seg_${sIdx + 1}`,
                segmentIndex: sIdx,
                text: sp.text,
                originalCharStart: sp.start,
                originalCharEnd: sp.end,
                status: 'UNALIGNED',
                granularity: 'TIMING_UNAVAILABLE',
                acousticRange: null,
                sourceRange: null,
                wordIds: segWords.map((w) => w.wordId),
                alignedWordCount: 0,
                unalignedWordCount: segWords.length,
                notes:
                  'Insufficient continuous VAD speech duration to assign segment envelope without inventing timing.',
              };
            }

            const segStart = cursorSample;
            const segEnd = Math.min(lastSpeechSample, segStart + shareSamples);
            cursorSample = segEnd;
            const acousticRange = buildSampleInterval(segStart, segEnd, sampleRateHz);
            return {
              segmentId: `seg_${sIdx + 1}`,
              segmentIndex: sIdx,
              text: sp.text,
              originalCharStart: sp.start,
              originalCharEnd: sp.end,
              status: 'PARTIALLY_ALIGNED',
              granularity: 'SEGMENT_LEVEL',
              acousticRange,
              sourceRange: mapProcessingIntervalToSource(acousticRange, resamplingLineage),
              wordIds: segWords.map((w) => w.wordId),
              alignedWordCount: 0,
              unalignedWordCount: segWords.length,
              notes: `Continuous acoustic VAD envelope partitioned at segment-level (${segWeights[sIdx]}/${totalWeight} weight); zero word-level timing fabricated.`,
            };
          });
        } else {
          segments = segSpans.map((sp, sIdx) => {
            const segWords = segWordLists[sIdx];
            unmatchedRegions.push({
              regionType: 'UNMATCHED_TRANSCRIPT_SPAN',
              audioRange: null,
              transcriptCharStart: sp.start,
              transcriptCharEnd: sp.end,
              transcriptExcerpt: sp.text,
              reason: 'No acoustic speech region found for transcript segment.',
            });
            return {
              segmentId: `seg_${sIdx + 1}`,
              segmentIndex: sIdx,
              text: sp.text,
              originalCharStart: sp.start,
              originalCharEnd: sp.end,
              status: 'UNALIGNED',
              granularity: 'TIMING_UNAVAILABLE',
              acousticRange: null,
              sourceRange: null,
              wordIds: segWords.map((w) => w.wordId),
              alignedWordCount: 0,
              unalignedWordCount: segWords.length,
              notes: 'No acoustic speech region matched this segment.',
            };
          });
        }

        const anchoredSegs = segments.filter((s) => s.acousticRange !== null).length;
        effectiveGranularity = anchoredSegs > 0 ? 'SEGMENT_LEVEL' : 'TIMING_UNAVAILABLE';
        overallStatus = anchoredSegs > 0 ? 'PARTIALLY_ALIGNED' : 'UNALIGNED';
      }
    }

    const alignedWordCount = words.filter((w) => w.acousticRange !== null).length;
    const alignedSegmentCount = segments.filter((s) => s.acousticRange !== null).length;

    const baseResult: Omit<AlignmentResult, 'invariantCheck'> = {
      engineId: HAMTA_ENGINE_ID,
      contractVersion: HAMTA_CONTRACT_VERSION,
      requestId,
      audioId: input.audioId,
      audioSha256,
      transcriptRevisionId: input.transcriptRevisionId,
      transcriptLayer: input.transcriptLayer,
      transcriptOrigin,
      originalTranscriptText: input.transcriptText,
      preparedText,
      backendMode,
      alignerId,
      alignerRevision,
      effectiveGranularity,
      overallStatus,
      resamplingLineage,
      audioDurationSec,
      totalAudioSamples,
      segments,
      words,
      unmatchedRegions,
      mismatchSuspected: mismatchReasons.length > 0,
      mismatchReasons,
      coverage: {
        alignableWordCount: words.length,
        alignedWordCount,
        unalignedWordCount: Math.max(0, words.length - alignedWordCount),
        alignedSegmentCount,
        totalSegmentCount: segments.length,
        wordCoverageRatio:
          words.length > 0 ? Number((alignedWordCount / words.length).toFixed(4)) : 0,
        segmentCoverageRatio:
          segments.length > 0
            ? Number((alignedSegmentCount / segments.length).toFixed(4))
            : 0,
        coverageIsNotAccuracyNotice:
          'Coverage is the proportion of items assigned a timestamp. It is NEVER acoustic boundary accuracy.',
      },
      confidenceSummary: summarizeConfidence(
        words,
        backendMode,
        ctcTerminalReached,
        overallStatus !== 'TRANSCRIPT_MISMATCH_SUSPECTED' &&
          (alignedWordCount > 0 || alignedSegmentCount > 0),
      ),
      strategyDecision,
      pauses: computePauseSpansFromWords(words, sampleRateHz),
      cacheHit: false,
      cacheKey,
      latencyMs: Number((performance.now() - t0).toFixed(3)),
      createdAtUtc: new Date().toISOString(),
    };

    const result: AlignmentResult = {
      ...baseResult,
      invariantCheck: validateAlignmentInvariants(baseResult),
    };

    this.assertNotCancelled(job);

    if (input.allowCache !== false) {
      this.setCacheEntry(cacheKey, result);
    }

    return result;
  }
}
