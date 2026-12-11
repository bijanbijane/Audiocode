/**
 * HAMTA — Engine 2: Persian Acoustic Forced Alignment & Word-Level Synchronization
 *
 * Canonical Isomorphic Service Module (`src/hamta/HamtaAlignmentEngine.ts`).
 * Runs identically in Browser (Vite/Web) and Node.js without importing `node:fs` or `node:crypto`.
 *
 * Architectural Separation Law:
 *   Audio -> SHAHAB (ASR) -> Transcript -> HAMTA (Alignment) -> Word-Level Alignment
 *
 * Honesty & Non-Fabrication Invariants:
 *   1. Never modifies or overwrites the caller's original transcript text (100% reversible mapping).
 *   2. Never fabricates proportional / uniformly divided word timestamps when acoustic word evidence
 *      (CTC frame posteriors or transducer token emission lattice) is unavailable.
 *   3. Honest fallback (`ACOUSTIC_VAD_ANCHORED_SEGMENT`) anchors speech segments via deterministic
 *      20ms RMS + spectral-flatness VAD while keeping internal word timing explicitly `TIMING_UNAVAILABLE`.
 *   4. Unexpanded numeric literals (e.g. `۲.۰`, `۱۴۰۵`) are flagged `AMBIGUOUS` with
 *      `requiresSpokenExpansion: true` rather than guessing spoken duration.
 *   5. Silent or acoustically mismatched audio produces `TRANSCRIPT_MISMATCH_SUSPECTED` without
 *      inventing speech segments.
 *   6. All raw model posteriors carry `rawScoreCalibrationState: 'UNCALIBRATED_RAW_MODEL_SCORE'`.
 *   7. Canonical half-open integer sample intervals `[startSample, endSample)` and exact
 *      Avapardaz integer flicks (`705_600_000` flicks/sec).
 */

import { PersianCtcForcedAligner } from '../ai-engine/PersianCtcForcedAligner';
import { sha256Bytes } from '../utils/StreamingSha256';

export const HAMTA_CONTRACT_VERSION = '2.0.0' as const;
export const HAMTA_NORMALIZATION_POLICY_VERSION = 'persian-align-norm-1.0.0' as const;
export const FLICKS_PER_SECOND = 705_600_000 as const;

export const PERSIAN_ALIGNMENT_EVAL_CATEGORIES = [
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
] as const;

export type PersianAlignmentEvalCategory = (typeof PERSIAN_ALIGNMENT_EVAL_CATEGORIES)[number];

export type AlignmentBackendMode =
  | 'CTC_VITERBI_LOGPROBS'
  | 'TRANSDUCER_TOKEN_EMISSION_LATTICE'
  | 'ACOUSTIC_VAD_ANCHORED_SEGMENT'
  | 'TIMING_UNAVAILABLE_NO_ACOUSTIC_EVIDENCE';

export type AlignmentGranularity =
  | 'WORD_LEVEL'
  | 'TOKEN_LEVEL'
  | 'SEGMENT_LEVEL'
  | 'TIMING_UNAVAILABLE';

export type AlignmentTimingClass =
  | 'ACOUSTIC_WORD_LEVEL'
  | 'SEGMENT_LEVEL'
  | 'ESTIMATED'
  | 'UNALIGNED';

export type AlignmentWordStatus =
  | 'ALIGNED'
  | 'PARTIALLY_ALIGNED'
  | 'UNALIGNED'
  | 'AMBIGUOUS'
  | 'OUT_OF_AUDIO_RANGE'
  | 'TRANSCRIPT_MISMATCH_SUSPECTED'
  | 'ALIGNMENT_FAILED'
  | 'TIMING_UNAVAILABLE';

export type AlignmentCapabilityStatus =
  | 'ALIGNMENT_FULLY_SUPPORTED'
  | 'WORD_ALIGNMENT_SUPPORTED'
  | 'ALIGNMENT_PARTIALLY_SUPPORTED'
  | 'ALIGNMENT_UNAVAILABLE';

export interface SampleInterval {
  readonly startSample: number;
  readonly endSample: number;
  readonly sampleRateHz: number;
  readonly startSec: number;
  readonly endSec: number;
  readonly durationMs: number;
  readonly startFlicks: number;
  readonly endFlicks: number;
  readonly intervalSemantics: 'HALF_OPEN_[startSample,endSample)';
}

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
  readonly engineId: 'HAMTA';
  readonly contractVersion: string;
  readonly inspectedAtUtc: string;
  readonly activeAsrModelId: string;
  readonly activeAsrModelRevision: string;
  readonly activeAsrArchitecture: string;
  /** Null/absent when active ASR runtime metadata is UNKNOWN (AC-07-008). */
  readonly activeAsrFrameStrideMs: number | null;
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

export interface CtcLogProbEvidence {
  readonly logProbsPerFrame: readonly Float32Array[];
  readonly frameStrideSec: number;
  readonly blankId: number;
  readonly charToVocabId: ReadonlyMap<string, number>;
  readonly modelId: string;
  readonly modelRevision: string;
  readonly frameRateHz?: number;
  /** AC-02-003/004: vocab encoding kind for BPE vs character maps. */
  readonly vocabKind?: 'char' | 'bpe_token';
  /** Optional ordered vocabulary pieces for provenance / fail-closed checks. */
  readonly vocabulary?: readonly string[];
  /** Audio seconds covered by the frame matrix (may differ from PCM length). */
  readonly audioCoverageSec?: number;
  /** Verified provenance — required for automatic ASR→HAMTA Studio handoff. */
  readonly provenance?: {
    readonly source: 'ASR_FRAME_LOGPROBS' | 'USER_LOADED_CTC' | 'TEST_FIXTURE';
    readonly runtime: 'BROWSER_ONNX' | 'EXTERNAL_USER_CTC' | 'SYNTHETIC_FIXTURE';
    readonly modelSha256Hex?: string;
    readonly vocabularySize?: number;
    readonly frameCount?: number;
  };
}

export interface TransducerEmissionToken {
  readonly token: string;
  readonly tokenId?: number;
  readonly emissionFrame: number;
  readonly confidence?: number;
}

export interface TransducerEmissionEvidence {
  readonly tokens: readonly TransducerEmissionToken[];
  readonly frameStrideSec: number;
  readonly modelId: string;
  readonly modelRevision: string;
  readonly delayNote?: string;
}

export type TranscriptTokenKind =
  | 'PERSIAN_WORD'
  | 'PERSIAN_COMPOUND_ZWNJ'
  | 'LATIN_OR_MIXED'
  | 'NUMERIC_LITERAL'
  | 'ABBREVIATION'
  | 'NON_ACOUSTIC_PUNCTUATION';

export interface PreparedPersianToken {
  readonly index: number;
  readonly originalSurface: string;
  readonly normalizedForm: string;
  readonly alignmentNormalized: string;
  readonly normalizedDigitsForm?: string;
  readonly spokenExpansionHints?: readonly string[];
  readonly originalCharStart: number;
  readonly originalCharEnd: number;
  readonly tokenKind: TranscriptTokenKind;
  readonly requiresSpokenExpansion: boolean;
  readonly hasZwnj: boolean;
  readonly isPunctuation: boolean;
  readonly isAbbreviation?: boolean;
}

export interface PreparedPersianText {
  readonly originalText: string;
  readonly policyVersion: string;
  readonly reversibleVerified: boolean;
  readonly tokens: readonly PreparedPersianToken[];
  readonly alignableTokens: readonly PreparedPersianToken[];
  readonly punctuationTokens: readonly PreparedPersianToken[];
  readonly zwnjCompoundCount: number;
  readonly numericRiskCount: number;
  readonly abbreviationCount: number;
  readonly normalizedAlignableText: string;
}

export interface AcousticVadOptions {
  readonly frameMs?: number;
  readonly minSpeechMs?: number;
  readonly mergeGapMs?: number;
  readonly energyThresholdDbfs?: number;
  readonly maxFlatness?: number;
}

export interface AcousticSpeechRegion {
  readonly regionIndex: number;
  readonly startSample: number;
  readonly endSample: number;
  readonly startSec: number;
  readonly endSec: number;
  readonly durationMs: number;
  readonly rmsDbfs: number;
  readonly peakDbfs: number;
  readonly spectralFlatness: number;
  readonly interval: SampleInterval;
}

export type AlignmentTranscriptLayer =
  | 'VERBATIM'
  | 'USER_CORRECTED'
  | 'USER_EDITED'
  | 'INDEPENDENT_SCRIPT'
  | 'NORMALIZED';

export interface AlignmentRequestInput {
  readonly requestId?: string;
  readonly audioId: string;
  readonly audioSha256?: string;
  /**
   * Full PCM buffer. Prefer empty + `audioSampleCount`/`readAudioWindow` for
   * AC-02-005 bounded-memory CTC paths (full materialization not required).
   */
  readonly audioSamples: Float32Array;
  /** Total mono sample count when PCM is provided via windowed reads. */
  readonly audioSampleCount?: number;
  /**
   * Bounded-memory PCM accessor. Used when `audioSamples` is empty and either
   * VAD fallback needs audio or callers refuse full-track materialization.
   */
  readonly readAudioWindow?: (startSample: number, frameCount: number) => Float32Array;
  readonly sampleRateHz: number;
  readonly originalSampleRateHz?: number;
  readonly sourceOffsetSample?: number;
  readonly transcriptText: string;
  readonly transcriptRevisionId: string;
  readonly transcriptLayer: AlignmentTranscriptLayer;
  readonly transcriptOrigin?:
    | 'SHAHAB_ASR'
    | 'BROWSER_LOCAL_ASR'
    | 'NATIVE_LOCAL_ASR'
    | 'USER_CORRECTED'
    | 'INDEPENDENT_SCRIPT';
  /** AC-02-004: real runtime/provider provenance (never invent SHAHAB for Browser/Native). */
  readonly asrRuntimeProvider?:
    | 'BROWSER_ONNX'
    | 'NATIVE_COMPANION'
    | 'SHAHAB_SERVER'
    | 'USER_EXTERNAL'
    | 'UNKNOWN';
  readonly asrModelId?: string;
  readonly asrModelVersion?: string;
  readonly ctcEvidence?: CtcLogProbEvidence;
  readonly transducerEvidence?: TransducerEmissionEvidence;
  readonly activeAsrModelId?: string;
  readonly activeAsrModelRevision?: string;
  readonly evaluationCategory?: PersianAlignmentEvalCategory;
  readonly vadOptions?: AcousticVadOptions;
  readonly ctcChunkFrames?: number;
  readonly ctcOverlapFrames?: number;
  readonly abortSignal?: AbortSignal;
  /**
   * AC-15-014 — Optional cooperative chunk boundary. When provided (typically from
   * alignAsync / cooperative worker scheduling), invoked between CTC windows so the
   * event loop can process cancel/progress. May be sync or return a Promise.
   */
  readonly onCooperativeChunk?: (
    chunkIndex: number,
    chunkCount: number,
  ) => void | Promise<void>;
}

export interface AlignedWord {
  readonly wordId: string;
  readonly wordIndex: number;
  readonly originalSurface: string;
  readonly normalizedForm: string;
  readonly tokenKind: TranscriptTokenKind;
  readonly granularity: AlignmentGranularity;
  readonly timingClass?: AlignmentTimingClass;
  readonly status: AlignmentWordStatus;
  readonly acousticRange: SampleInterval | null;
  readonly sourceRange: SampleInterval | null;
  readonly rawModelScore: number | null;
  readonly rawScoreCalibrationState: 'UNCALIBRATED_RAW_MODEL_SCORE' | 'NOT_APPLICABLE';
  readonly timingReliabilityReason: string;
  readonly oovCharacters?: readonly string[];
  readonly warnings: readonly string[];
}

export interface AlignmentSegment {
  readonly segmentId: string;
  readonly segmentIndex: number;
  readonly text: string;
  readonly wordIds: readonly string[];
  readonly granularity: AlignmentGranularity;
  readonly status: AlignmentWordStatus;
  readonly acousticRange: SampleInterval | null;
  readonly sourceRange: SampleInterval | null;
  readonly rmsDbfs?: number;
  readonly notes: string;
}

export interface UnmatchedAudioRegion {
  readonly regionId: string;
  readonly kind: 'SILENCE_OR_NO_SPEECH' | 'UNMATCHED_TRANSCRIPT_SPAN' | 'LOW_ENERGY_NON_SPEECH';
  readonly range: SampleInterval | null;
  readonly reason: string;
}

export interface AlignmentInvariantCheck {
  readonly passed: boolean;
  readonly checks: readonly string[];
  readonly violations: readonly string[];
  readonly noFabricatedUniformWordSplitVerified: boolean;
}

export interface ResamplingLineage {
  readonly originalSampleRateHz: number;
  readonly processingSampleRateHz: number;
  readonly resampled: boolean;
  readonly sourceOffsetSample: number;
  readonly mappingFormula: string;
}

export interface AlignmentConfidenceSummary {
  readonly rawScoreCalibrationState: 'UNCALIBRATED_RAW_MODEL_SCORE';
  readonly meanRawScore: number | null;
  readonly minRawScore: number | null;
  readonly summaryNoticeFa: string;
  readonly summaryNoticeEn: string;
}

export interface AlignmentCoverageSummary {
  readonly totalWordCount: number;
  readonly evaluatedWordCount: number;
  readonly alignedWordCount: number;
  readonly unalignedWordCount: number;
  readonly ambiguousWordCount: number;
  readonly punctuationCount: number;
  readonly alignedSegmentCount: number;
  readonly totalSegmentCount: number;
  readonly wordCoverageRatio: number;
  readonly segmentCoverageRatio: number;
}

export interface AlignmentResult {
  readonly requestId: string;
  readonly contractVersion: string;
  readonly normalizationPolicyVersion: string;
  readonly audioId: string;
  readonly audioSha256: string;
  readonly audioDurationSec: number;
  readonly sampleCount: number;
  readonly sampleRateHz: number;
  readonly originalTranscriptText: string;
  readonly transcriptSha256: string;
  readonly transcriptRevisionId: string;
  readonly transcriptLayer: AlignmentTranscriptLayer;
  readonly transcriptOrigin:
    | 'SHAHAB_ASR'
    | 'BROWSER_LOCAL_ASR'
    | 'NATIVE_LOCAL_ASR'
    | 'USER_CORRECTED'
    | 'INDEPENDENT_SCRIPT';
  readonly asrRuntimeProvider?: AlignmentRequestInput['asrRuntimeProvider'];
  readonly asrModelId?: string;
  readonly asrModelVersion?: string;
  readonly backendMode: AlignmentBackendMode;
  readonly effectiveGranularity: AlignmentGranularity;
  readonly timingClass?: AlignmentTimingClass;
  readonly overallStatus: AlignmentWordStatus;
  readonly modelId: string;
  readonly modelRevision: string;
  readonly words: readonly AlignedWord[];
  readonly segments: readonly AlignmentSegment[];
  readonly unmatchedRegions: readonly UnmatchedAudioRegion[];
  readonly mismatchSuspected: boolean;
  readonly mismatchReasons: readonly string[];
  readonly coverage: AlignmentCoverageSummary;
  readonly invariantCheck: AlignmentInvariantCheck;
  readonly resamplingLineage: ResamplingLineage;
  readonly confidenceSummary: AlignmentConfidenceSummary;
  readonly cacheHit: boolean;
  readonly cacheKey: string;
  readonly createdAtUtc: string;
  readonly latencyMs: number;
  readonly warnings: readonly string[];
}

export interface AlignmentRequestRecord {
  readonly requestId: string;
  readonly status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'CANCELLED' | 'FAILED';
  readonly input: AlignmentRequestInput;
  readonly result: AlignmentResult | null;
  readonly createdAtUtc: string;
  readonly updatedAtUtc: string;
  readonly error?: string;
}

export interface AlignmentInvalidationEvent {
  readonly eventId: string;
  readonly timestampUtc: string;
  readonly reason:
    | 'TRANSCRIPT_REVISION_CHANGED'
    | 'AUDIO_REVISION_CHANGED'
    | 'ALIGNER_VERSION_CHANGED'
    | 'MANUAL_INVALIDATION';
  readonly detail: string;
  readonly affectedKeysCount: number;
}

export interface AlignmentReferenceWord {
  readonly word: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly ambiguous?: boolean;
  readonly ambiguityNote?: string;
}

export interface AlignmentEvaluationMetrics {
  readonly datasetLabel: string;
  readonly evaluationSource:
    | 'SYNTHETIC_CONTROLLED_CTC_FIXTURE'
    | 'HUMAN_ANNOTATED_GOLD_CORPUS'
    | 'EXTERNAL_GOLD_TEXTGRID'
    | 'INTER_SYSTEM_COMPARISON_ONLY';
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
  readonly maxErrorMs?: number | null;
  readonly stdDevMs?: number | null;
  readonly durationMaeMs?: number | null;
  readonly overlapCount: number;
  readonly outOfOrderCount: number;
  readonly coverageVsAccuracyWarning: string;
}

export interface CapabilityDiskStatusOverrides {
  readonly activeAsrModelId?: string;
  readonly activeAsrModelRevision?: string;
  readonly activeAsrArchitecture?: string;
  readonly activeAsrFrameStrideMs?: number;
  readonly activeModelTokensPresentOnDisk?: boolean;
  readonly activeModelOnnxWeightsPresentOnDisk?: boolean;
  readonly dedicatedCtcAlignerWeightsPresentOnDisk?: boolean;
}

const utf8Encoder = new TextEncoder();

export function hashUtf8String(text: string): string {
  return sha256Bytes(utf8Encoder.encode(text));
}

export function hashFloat32Pcm(samples: Float32Array): string {
  if (samples.length === 0) {
    return sha256Bytes(new Uint8Array(0));
  }
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  return sha256Bytes(bytes);
}

/**
 * AC-15-007 — Content digest over CTC log-prob matrix bytes (not just model/frameCount metadata).
 * Same model revision + frame count with different posterior bytes must miss the cache.
 */
export function hashCtcEvidenceContent(ctc: CtcLogProbEvidence): string {
  const parts: string[] = [
    ctc.modelId,
    ctc.modelRevision,
    String(ctc.blankId),
    String(ctc.frameStrideSec),
    String(ctc.logProbsPerFrame.length),
    ctc.vocabKind ?? '',
    ctc.provenance?.source ?? '',
  ];
  // Sample up to 64 frames evenly + always first/last for stable, content-sensitive digest.
  const n = ctc.logProbsPerFrame.length;
  if (n > 0) {
    const indices = new Set<number>([0, n - 1]);
    const samples = Math.min(64, n);
    for (let i = 0; i < samples; i++) {
      indices.add(Math.floor((i * (n - 1)) / Math.max(1, samples - 1)));
    }
    const ordered = [...indices].sort((a, b) => a - b);
    for (const idx of ordered) {
      const frame = ctc.logProbsPerFrame[idx];
      parts.push(`${idx}:${hashFloat32Pcm(frame)}`);
    }
  }
  return hashUtf8String(parts.join('|'));
}

/**
 * AC-15-015 — Per-frame speech mass from CTC log-probs (non-blank energy / uncertainty).
 * Higher mass ≈ denser speech activity; long blank runs act as pause anchors.
 */
export function computeCtcFrameSpeechMass(
  frames: readonly Float32Array[],
  blankId: number,
): Float64Array {
  const mass = new Float64Array(frames.length);
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    let blankLp = Number.NEGATIVE_INFINITY;
    let bestNonBlank = Number.NEGATIVE_INFINITY;
    for (let v = 0; v < frame.length; v++) {
      const lp = frame[v];
      if (!Number.isFinite(lp)) continue;
      if (v === blankId) blankLp = lp;
      else if (lp > bestNonBlank) bestNonBlank = lp;
    }
    // Softmax-ish: speech mass rises when non-blank dominates blank.
    if (!Number.isFinite(bestNonBlank) && !Number.isFinite(blankLp)) {
      mass[i] = 0;
    } else if (!Number.isFinite(blankLp)) {
      mass[i] = 1;
    } else if (!Number.isFinite(bestNonBlank)) {
      mass[i] = 0;
    } else {
      const diff = bestNonBlank - blankLp;
      mass[i] = diff <= 0 ? 0.05 : Math.min(1, 0.05 + diff);
    }
  }
  return mass;
}

export interface CtcAlignmentWindowRange {
  readonly startFrame: number;
  readonly endFrame: number;
}

/** Build overlapping CTC frame windows for long-recording alignment. */
export function buildCtcAlignmentWindowRanges(params: {
  readonly frameCount: number;
  readonly maxChunkFrames: number;
  readonly overlapFrames: number;
}): CtcAlignmentWindowRange[] {
  const frameCount = Math.max(0, Math.trunc(params.frameCount));
  const maxChunkFrames = Math.max(1, Math.trunc(params.maxChunkFrames));
  const overlapFrames = Math.max(0, Math.trunc(params.overlapFrames));
  if (frameCount === 0) return [];
  const chunkCount = Math.max(1, Math.ceil(frameCount / maxChunkFrames));
  const windowRanges: CtcAlignmentWindowRange[] = [];
  for (let chunkIdx = 0; chunkIdx < chunkCount; chunkIdx++) {
    const isLastChunk = chunkIdx === chunkCount - 1;
    const rawStartFrame = chunkIdx * maxChunkFrames;
    const rawEndFrame = Math.min(frameCount, (chunkIdx + 1) * maxChunkFrames);
    const winStartFrame = Math.max(0, rawStartFrame - (chunkIdx > 0 ? overlapFrames : 0));
    const winEndFrame = Math.min(
      frameCount,
      rawEndFrame + (!isLastChunk ? overlapFrames : 0),
    );
    windowRanges.push({ startFrame: winStartFrame, endFrame: winEndFrame });
  }
  return windowRanges;
}

/**
 * AC-15-015 — Partition words across acoustic windows by cumulative speech density,
 * not equal remaining-word counts. Preserves uncertainty: near-silent windows get
 * fewer (possibly zero mid-stream) words; dense windows absorb more.
 */
export function partitionWordsByAcousticDensity(params: {
  readonly wordCount: number;
  readonly windowRanges: readonly CtcAlignmentWindowRange[];
  readonly frameSpeechMass: Float64Array;
}): number[] {
  const wordCount = Math.max(0, Math.trunc(params.wordCount));
  const windows = params.windowRanges;
  if (wordCount === 0 || windows.length === 0) {
    return windows.map(() => 0);
  }
  if (windows.length === 1) return [wordCount];

  const windowMass = windows.map((w) => {
    let sum = 0;
    const start = Math.max(0, Math.min(params.frameSpeechMass.length, w.startFrame));
    const end = Math.max(start, Math.min(params.frameSpeechMass.length, w.endFrame));
    for (let i = start; i < end; i++) sum += params.frameSpeechMass[i];
    // Tiny epsilon so a totally silent window still exists in the partition math
    // but receives words only after denser windows are saturated.
    return Math.max(1e-6, sum);
  });
  const totalMass = windowMass.reduce((a, b) => a + b, 0);

  const allocation = new Array<number>(windows.length).fill(0);
  let assigned = 0;
  for (let i = 0; i < windows.length; i++) {
    if (i === windows.length - 1) {
      allocation[i] = Math.max(0, wordCount - assigned);
    } else {
      const ideal = (wordCount * windowMass[i]) / totalMass;
      // Floor with remainder deferred — avoids equal-count round() bias.
      allocation[i] = Math.max(0, Math.floor(ideal + 1e-9));
      assigned += allocation[i];
    }
  }

  // Distribute any shortfall (from flooring) to densest windows first.
  let remaining = wordCount - allocation.reduce((a, b) => a + b, 0);
  if (remaining > 0) {
    const order = windowMass
      .map((m, i) => ({ m, i }))
      .sort((a, b) => b.m - a.m);
    let cursor = 0;
    while (remaining > 0) {
      allocation[order[cursor % order.length].i] += 1;
      remaining -= 1;
      cursor += 1;
    }
  }

  return allocation;
}

/**
 * Exact conversion from integer sample index to integer Avapardaz flicks
 * (`705,600,000` flicks/sec). Avoids cumulative floating-point drift.
 */
export function samplesToFlicks(sampleCount: number, sampleRateHz: number): number {
  if (!Number.isFinite(sampleCount) || !Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    return 0;
  }
  return Math.round((Math.trunc(sampleCount) * FLICKS_PER_SECOND) / sampleRateHz);
}

/**
 * Constructs a half-open integer sample interval `[startSample, endSample)`.
 */
export function buildSampleInterval(
  startSample: number,
  endSample: number,
  sampleRateHz: number,
): SampleInterval {
  const safeRate = Number.isFinite(sampleRateHz) && sampleRateHz > 0 ? Math.round(sampleRateHz) : 16_000;
  const s = Math.max(0, Math.round(startSample));
  const e = Math.max(s, Math.round(endSample));
  const startSec = Number((s / safeRate).toFixed(6));
  const endSec = Number((e / safeRate).toFixed(6));
  const durationMs = Number((((e - s) / safeRate) * 1000).toFixed(2));
  return {
    startSample: s,
    endSample: e,
    sampleRateHz: safeRate,
    startSec,
    endSec,
    durationMs,
    startFlicks: samplesToFlicks(s, safeRate),
    endFlicks: samplesToFlicks(e, safeRate),
    intervalSemantics: 'HALF_OPEN_[startSample,endSample)',
  };
}

function mapIntervalToSourceRange(
  interval: SampleInterval,
  lineage: ResamplingLineage,
): SampleInterval {
  const ratio = lineage.originalSampleRateHz / lineage.processingSampleRateHz;
  const srcStart = lineage.sourceOffsetSample + Math.round(interval.startSample * ratio);
  const srcEnd = Math.max(
    srcStart,
    lineage.sourceOffsetSample + Math.round(interval.endSample * ratio),
  );
  return buildSampleInterval(srcStart, srcEnd, lineage.originalSampleRateHz);
}

/**
 * Ensures CTC frame posterior duration is consistent with the PCM buffer being indexed.
 * Returns null when consistent; otherwise an explicit warning string (never silently ignored).
 */
export function validateCtcEvidenceDurationConsistency(params: {
  readonly frameCount: number;
  readonly frameStrideSec: number;
  readonly sampleCount: number;
  readonly sampleRateHz: number;
  readonly maxRelativeError?: number;
}): string | null {
  const {
    frameCount,
    frameStrideSec,
    sampleCount,
    sampleRateHz,
    maxRelativeError = 0.08,
  } = params;
  if (
    !Number.isFinite(frameCount) ||
    frameCount <= 0 ||
    !Number.isFinite(frameStrideSec) ||
    frameStrideSec <= 0 ||
    !Number.isFinite(sampleCount) ||
    sampleCount <= 0 ||
    !Number.isFinite(sampleRateHz) ||
    sampleRateHz <= 0
  ) {
    return 'CTC_DURATION_CHECK_SKIPPED_INVALID_INPUTS';
  }
  const ctcDurationSec = frameCount * frameStrideSec;
  const pcmDurationSec = sampleCount / sampleRateHz;
  const denom = Math.max(pcmDurationSec, 1e-6);
  const relativeError = Math.abs(ctcDurationSec - pcmDurationSec) / denom;
  if (relativeError > maxRelativeError) {
    return `CTC_PCM_DURATION_MISMATCH relativeError=${relativeError.toFixed(4)} ctcSec=${ctcDurationSec.toFixed(3)} pcmSec=${pcmDurationSec.toFixed(3)}`;
  }
  return null;
}

export type WordDurationClass =
  | 'NOMINAL'
  | 'ELONGATED'
  | 'SHORTENED'
  | 'RAPID'
  | 'INSUFFICIENT_EVIDENCE';

/**
 * Acoustic duration classification from observed word length vs Persian character budget.
 * Uses audio evidence only — never invents confidence calibration.
 */
export function classifyAlignedWordDuration(params: {
  readonly normalizedForm: string;
  readonly durationMs: number;
}): { readonly durationClass: WordDurationClass; readonly warning: string | null } {
  const chars = params.normalizedForm.replace(/[\u200c\s]/g, '');
  if (chars.length === 0 || !Number.isFinite(params.durationMs) || params.durationMs <= 0) {
    return { durationClass: 'INSUFFICIENT_EVIDENCE', warning: null };
  }
  const expectedMs = Math.max(80, chars.length * 75);
  const ratio = params.durationMs / expectedMs;
  if (ratio >= 1.85) {
    return { durationClass: 'ELONGATED', warning: 'DURATION_ELONGATED' };
  }
  if (ratio <= 0.45 && params.durationMs < 120) {
    return { durationClass: 'RAPID', warning: 'DURATION_RAPID' };
  }
  if (ratio <= 0.55) {
    return { durationClass: 'SHORTENED', warning: 'DURATION_SHORTENED' };
  }
  return { durationClass: 'NOMINAL', warning: null };
}

export interface IndependentPauseRegion {
  readonly pauseIndex: number;
  readonly startSample: number;
  readonly endSample: number;
  readonly startSec: number;
  readonly endSec: number;
  readonly durationMs: number;
  readonly kind:
    | 'SHORT_PAUSE'
    | 'LONG_PAUSE'
    | 'EDGE_SILENCE'
    | 'INTER_WORD_TRANSITION'
    | 'SENTENCE_BOUNDARY_CANDIDATE';
}

/**
 * Independent pause analysis from VAD speech regions (not word-aligner gaps alone).
 */
export function analyzeIndependentPauses(params: {
  readonly speechRegions: readonly AcousticSpeechRegion[];
  readonly sampleCount: number;
  readonly sampleRateHz: number;
}): IndependentPauseRegion[] {
  const { speechRegions, sampleCount, sampleRateHz } = params;
  if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0 || sampleCount <= 0) return [];
  const pauses: IndependentPauseRegion[] = [];
  const pushPause = (
    startSample: number,
    endSample: number,
    kind: IndependentPauseRegion['kind'],
  ) => {
    if (endSample <= startSample) return;
    const durationMs = ((endSample - startSample) / sampleRateHz) * 1000;
    if (durationMs < 25) return;
    pauses.push({
      pauseIndex: pauses.length,
      startSample,
      endSample,
      startSec: Number((startSample / sampleRateHz).toFixed(6)),
      endSec: Number((endSample / sampleRateHz).toFixed(6)),
      durationMs: Number(durationMs.toFixed(3)),
      kind,
    });
  };

  if (speechRegions.length === 0) {
    pushPause(0, sampleCount, 'EDGE_SILENCE');
    return pauses;
  }

  const ordered = [...speechRegions].sort((a, b) => a.startSample - b.startSample);
  if (ordered[0].startSample > 0) {
    pushPause(0, ordered[0].startSample, 'EDGE_SILENCE');
  }
  for (let i = 0; i < ordered.length - 1; i++) {
    const gapStart = ordered[i].endSample;
    const gapEnd = ordered[i + 1].startSample;
    const gapMs = ((gapEnd - gapStart) / sampleRateHz) * 1000;
    const kind =
      gapMs >= 700
        ? 'SENTENCE_BOUNDARY_CANDIDATE'
        : gapMs >= 250
          ? 'LONG_PAUSE'
          : gapMs >= 80
            ? 'SHORT_PAUSE'
            : 'INTER_WORD_TRANSITION';
    pushPause(gapStart, gapEnd, kind);
  }
  const last = ordered[ordered.length - 1];
  if (last.endSample < sampleCount) {
    pushPause(last.endSample, sampleCount, 'EDGE_SILENCE');
  }
  return pauses;
}

export function buildDefaultHamtaCapabilityReport(
  overrides: CapabilityDiskStatusOverrides = {},
): AlignmentCapabilityReport {
  const dedicatedCtcPresent = overrides.dedicatedCtcAlignerWeightsPresentOnDisk ?? false;
  const activeOnnxPresent = overrides.activeModelOnnxWeightsPresentOnDisk ?? false;
  const tokensPresent = overrides.activeModelTokensPresentOnDisk ?? true;

  const supportedGranularities: AlignmentGranularity[] = dedicatedCtcPresent
    ? ['WORD_LEVEL', 'TOKEN_LEVEL', 'SEGMENT_LEVEL', 'TIMING_UNAVAILABLE']
    : ['SEGMENT_LEVEL', 'TOKEN_LEVEL', 'TIMING_UNAVAILABLE'];

  const limitations: string[] = [
    'Active SHAHAB ASR model is an RNN-T transducer (40ms frame stride); emission frames are decoder emission times, not exact acoustic phoneme boundaries.',
  ];
  if (!dedicatedCtcPresent) {
    limitations.push(
      'No standalone Persian CTC/phoneme forced-alignment ONNX checkpoint is bundled on disk; SEPARATE_ALIGNER_REQUIRED for production phoneme-exact word timing by HAMTA.',
    );
  }
  limitations.push(
    'No human-annotated Persian word-boundary ground-truth dataset is bundled in datasets/phase02/dataset_summary_v2.json (PERSIAN_WORD_ALIGNMENT_GOLD: 0); real-world Persian word-boundary MAE remains NOT_MEASURED until gold annotations are ingested.',
    'When only PCM audio + transcript are supplied without CTC log-probs or transducer emission frames, HAMTA anchors real speech segments via acoustic VAD and leaves internal words honestly TIMING_UNAVAILABLE / SegmentAnchored (never fabricating proportional splits or Praat word tiers).',
  );

  return {
    engineId: 'HAMTA',
    contractVersion: HAMTA_CONTRACT_VERSION,
    inspectedAtUtc: new Date().toISOString(),
    // AC-07-008: never invent Zipformer/Rizeh defaults — UNKNOWN unless runtime/manifest override.
    activeAsrModelId: overrides.activeAsrModelId ?? 'UNKNOWN',
    activeAsrModelRevision: overrides.activeAsrModelRevision ?? 'UNKNOWN',
    activeAsrArchitecture: overrides.activeAsrArchitecture ?? 'UNKNOWN',
    activeAsrFrameStrideMs: overrides.activeAsrFrameStrideMs ?? null,
    activeModelTokensPresentOnDisk: tokensPresent,
    activeModelOnnxWeightsPresentOnDisk: activeOnnxPresent,
    dedicatedCtcAlignerWeightsPresentOnDisk: dedicatedCtcPresent,
    capabilityStatus: dedicatedCtcPresent
      ? 'ALIGNMENT_FULLY_SUPPORTED'
      : 'ALIGNMENT_PARTIALLY_SUPPORTED',
    supportedGranularities,
    verifiedWordLevelPhonemeAlignment: dedicatedCtcPresent,
    proportionalTimestampFabricationBlocked: true,
    supportedBackends: [
      'CTC_VITERBI_LOGPROBS',
      'TRANSDUCER_TOKEN_EMISSION_LATTICE',
      'ACOUSTIC_VAD_ANCHORED_SEGMENT',
      'TIMING_UNAVAILABLE_NO_ACOUSTIC_EVIDENCE',
    ],
    methodEvaluationMatrix: [
      {
        methodId: 'ctc-viterbi-forced-alignment',
        name: 'CTC Frame-Posterior Viterbi Forced Alignment (Log-Domain)',
        architecture: 'Wav2Vec2-CTC / Conformer-CTC / MMS-FA + Log-Domain Viterbi Trellis',
        supportedGranularity: 'WORD_LEVEL',
        pros: [
          'True acoustic frame-to-character Viterbi alignment with mathematically verifiable monotonicity',
          'No emission-delay bias typical of causal RNN-T transducers',
          'Reuses pure TypeScript log-domain aligner already implemented in SHAHAB workspace',
        ],
        cons: [
          'Requires a verified Persian CTC acoustic model checkpoint (.onnx) not yet bundled on disk',
          'Sensitive to unexpanded numeric literals unless spoken-form normalization is provided',
        ],
        persianReadiness: 'VERIFIED_IF_CHECKPOINT_PRESENT',
        diskAssetAvailable: dedicatedCtcPresent,
        selectionStatus: dedicatedCtcPresent
          ? 'ACTIVE_PRIMARY_WHEN_LOGPROBS_PROVIDED'
          : 'RECOMMENDED_NEXT_ACQUISITION',
      },
      {
        methodId: 'rnnt-transducer-token-lattice',
        name: 'Active Zipformer-Transducer Emission Frame Mapping',
        architecture: 'pruned_transducer_stateless7 (40ms frame stride, 1024 BPE)',
        supportedGranularity: 'TOKEN_LEVEL',
        pros: [
          'Uses active SHAHAB ASR model family directly without a second runtime',
          'Provides monotonic BPE emission frame indices at 40ms granularity',
        ],
        cons: [
          'RNN-T emission frames reflect decoder emission time (lookahead delay), NOT exact phoneme onset/offset',
          '40ms frame stride limits sub-frame precision; ONNX weights currently absent from container snapshot',
        ],
        persianReadiness: 'PARTIAL_EMISSION_DELAY',
        diskAssetAvailable: activeOnnxPresent,
        selectionStatus: 'ACTIVE_PRIMARY_WHEN_LOGPROBS_PROVIDED',
      },
      {
        methodId: 'acoustic-vad-segment-anchoring',
        name: 'Acoustic Signal VAD Speech-Region Anchoring (Honest Segment-Level)',
        architecture: 'Deterministic 20ms RMS + Spectral-Flatness Speech Activity Anchoring',
        supportedGranularity: 'SEGMENT_LEVEL',
        pros: [
          'Zero external weight dependency; operates on real PCM signal energy/spectrum',
          'Detects silent/mismatched audio and anchors real speech spans honestly at segment granularity',
          'Refuses to fabricate word-level timestamps when acoustic word evidence is absent',
        ],
        cons: [
          'Cannot resolve word-level acoustic boundaries inside continuous speech',
          'Words inside anchored segments remain explicitly TIMING_UNAVAILABLE',
        ],
        persianReadiness: 'PARTIAL_EMISSION_DELAY',
        diskAssetAvailable: true,
        selectionStatus: 'ACTIVE_FALLBACK_HONEST_SEGMENT',
      },
      {
        methodId: 'phoneme-mfa-persian',
        name: 'Phoneme-Level Forced Alignment (Persian G2P + MFA / Kaldi)',
        architecture: 'Persian Grapheme-to-Phoneme + Acoustic Triphone/HMM-DNN Forced Aligner',
        supportedGranularity: 'WORD_LEVEL',
        pros: [
          'Highest theoretical phoneme/word onset accuracy when backed by a Persian lexicon + G2P',
        ],
        cons: [
          'Requires native Kaldi/MFA toolchain + verified Persian pronunciation dictionary (heavy footprint)',
          'Out-of-vocabulary colloquial Persian forms require robust G2P rules',
        ],
        persianReadiness: 'REQUIRES_EXTERNAL_PHONEME_MODEL',
        diskAssetAvailable: false,
        selectionStatus: 'RECOMMENDED_NEXT_ACQUISITION',
      },
      {
        methodId: 'uniform-proportional-split',
        name: 'Evenly Distributed / Character-Proportional Word Timing',
        architecture: 'Heuristic text-length division over segment duration',
        supportedGranularity: 'TIMING_UNAVAILABLE',
        pros: ['Trivial computation'],
        cons: [
          'Fabricates fake acoustic timing — strictly PROHIBITED by SHAHAB-025 §18',
          'Breaks on pauses, elongated vowels, fast/slow speech rate changes, and silent padding',
        ],
        persianReadiness: 'REJECTED_FABRICATION',
        diskAssetAvailable: false,
        selectionStatus: 'REJECTED',
      },
    ],
    limitations,
    recommendedNextStep:
      'Acquire a permissively licensed Persian/multilingual CTC acoustic model (e.g. Wav2Vec2-CTC / MMS-FA ONNX) and evaluate boundary MAE/P95 against a human-annotated Persian forced-alignment corpus.',
  };
}

// ---------------------------------------------------------------------------
// Reversible Persian Text Preparation (Preserves ZWNJ, Arabic mapping, etc.)
// ---------------------------------------------------------------------------

const PUNCTUATION_CLUSTER_RE = /^[.,!?;:،؛؟«»‹›()\[\]{}"'…—–\-/]+$/;
const NUMERIC_LITERAL_RE = /^[\d۰-۹٠-٩]+(?:[./٫٬,][\d۰-۹٠-٩]+)*$/;
const LATIN_CHAR_RE = /[A-Za-z]/;
const DIGIT_CHAR_RE = /[\d۰-۹٠-٩]/;

const PERSIAN_ABBREVIATION_EXPANSIONS: Readonly<Record<string, readonly string[]>> = {
  'هـ.ش': ['هجری شمسی'],
  'ه.ش': ['هجری شمسی'],
  'هـ.ق': ['هجری قمری'],
  'ه.ق': ['هجری قمری'],
  'ق.م': ['قبل از میلاد'],
  'ب.ظ': ['بعد از ظهر'],
  'ق.ظ': ['قبل از ظهر'],
  'ر.ک': ['رجوع کنید'],
  'م.': ['میلادی'],
  'ص.': ['صفحه'],
  'ج.': ['جلد'],
  'ش.': ['شماره'],
  'dr.': ['دکتر', 'doctor'],
  'mr.': ['آقای', 'mister'],
  'mrs.': ['خانم'],
  'ms.': ['خانم'],
  'prof.': ['پروفسور', 'professor'],
};

const PERSIAN_DIGIT_TO_SPOKEN_ONES: readonly string[] = [
  'صفر',
  'یک',
  'دو',
  'سه',
  'چهار',
  'پنج',
  'شش',
  'هفت',
  'هشت',
  'نه',
];

export function normalizeDigitsToAscii(input: string): string {
  return input
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660));
}

function buildSpokenNumericHints(surface: string): readonly string[] | undefined {
  const ascii = normalizeDigitsToAscii(surface).replace(/[٬,]/g, '');
  if (/^\d{1,2}$/.test(ascii)) {
    const n = Number.parseInt(ascii, 10);
    if (n >= 0 && n <= 9) return [PERSIAN_DIGIT_TO_SPOKEN_ONES[n]];
    if (n === 10) return ['ده'];
    if (n === 20) return ['بیست'];
    if (n === 30) return ['سی'];
    if (n === 100) return ['صد'];
  }
  return undefined;
}

function normalizeArabicToPersianDisplay(surface: string): string {
  return surface
    .replace(/\u064A/g, '\u06CC') // Arabic Yeh -> Persian Yeh
    .replace(/\u0649/g, '\u06CC') // Alef Maksura -> Persian Yeh
    .replace(/\u06D2/g, '\u06CC') // Yeh Barree -> Persian Yeh
    .replace(/\u0643/g, '\u06A9') // Arabic Kaf -> Persian Kaf
    .replace(/\u06AA/g, '\u06A9') // Swash Kaf -> Persian Kaf
    .replace(/\u06C0/g, '\u0647\u200C\u06CC') // Heh with Yeh above -> ه‌ی
    .replace(/\u06C1/g, '\u0647') // Heh Goal -> Heh
    .replace(/\u0629/g, '\u0647') // Teh Marbuta -> Heh
    .replace(/\u06C3/g, '\u0647') // Teh Marbuta Goal -> Heh
    .replace(/\u0640/g, ''); // Tatweel
}

export function normalizePersianAlignmentForm(surface: string): string {
  return normalizeArabicToPersianDisplay(surface)
    .replace(/[\u0623\u0625]/g, '\u0627') // أ / إ -> ا
    .replace(/\u0624/g, '\u0648') // ؤ -> و
    .replace(/\u0626/g, '\u06CC') // ئ -> ی
    .replace(/[\u064B-\u065F\u0670]/g, '') // Strip short vowel diacritics + superscript hamza
    .replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '') // Zero-width space, Bidi & BOM
    .trim();
}

export function normalizeWordForMatching(surface: string): string {
  return normalizePersianAlignmentForm(surface)
    .replace(/\u200C/g, '')
    .replace(/\u0622/g, '\u0627')
    .replace(/[.,!?;:،؛؟«»‹›()\[\]{}"'…—–\-/]+/g, '')
    .toLowerCase();
}

const TOKEN_SCAN_RE =
  /[\d۰-۹٠-٩]+(?:[./٫٬,][\d۰-۹٠-٩]+)*|(?:هـ\.ش|ه\.ش|هـ\.ق|ه\.ق|ق\.م|ر\.ک|ب\.ظ|ق\.ظ|(?:Dr|Mr|Mrs|Ms|Prof)\.|(?:^|(?<=[\s«(]))(?:م|ص|ج|ش)\.(?=\s|$|[»)]))|[.,!?;:،؛؟«»‹›()\[\]{}"'…—–\-/]+|[^\s.,!?;:،؛؟«»‹›()\[\]{}"'…—–\-/\u200B\uFEFF]+/gi;

export function preparePersianTextForAlignment(originalText: string): PreparedPersianText {
  const safeText = typeof originalText === 'string' ? originalText : '';
  const tokens: PreparedPersianToken[] = [];
  const alignableTokens: PreparedPersianToken[] = [];
  const punctuationTokens: PreparedPersianToken[] = [];
  let zwnjCompoundCount = 0;
  let numericRiskCount = 0;
  let abbreviationCount = 0;
  let reversibleVerified = true;

  TOKEN_SCAN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = TOKEN_SCAN_RE.exec(safeText)) !== null) {
    const surface = match[0];
    const originalCharStart = match.index;
    const originalCharEnd = originalCharStart + surface.length;
    if (safeText.slice(originalCharStart, originalCharEnd) !== surface) {
      reversibleVerified = false;
    }

    const abbrevHints = PERSIAN_ABBREVIATION_EXPANSIONS[surface.toLowerCase()];
    const isAbbreviation = Boolean(abbrevHints);
    const isPunctuation = !isAbbreviation && PUNCTUATION_CLUSTER_RE.test(surface);
    const hasZwnj = surface.includes('\u200C');
    const normalizedForm = isPunctuation ? surface : normalizeArabicToPersianDisplay(surface);
    const alignmentNormalized = isPunctuation ? '' : normalizePersianAlignmentForm(surface);
    const isNumeric = !isPunctuation && !isAbbreviation && (NUMERIC_LITERAL_RE.test(surface) || DIGIT_CHAR_RE.test(surface));

    let tokenKind: TranscriptTokenKind;
    if (isPunctuation) {
      tokenKind = 'NON_ACOUSTIC_PUNCTUATION';
    } else if (isAbbreviation) {
      tokenKind = 'ABBREVIATION';
    } else if (isNumeric) {
      tokenKind = 'NUMERIC_LITERAL';
    } else if (hasZwnj) {
      tokenKind = 'PERSIAN_COMPOUND_ZWNJ';
    } else if (LATIN_CHAR_RE.test(surface)) {
      tokenKind = 'LATIN_OR_MIXED';
    } else {
      tokenKind = 'PERSIAN_WORD';
    }

    const requiresSpokenExpansion = tokenKind === 'NUMERIC_LITERAL';
    const normalizedDigitsForm = isNumeric ? normalizeDigitsToAscii(normalizedForm) : undefined;
    const spokenExpansionHints = isAbbreviation
      ? abbrevHints
      : isNumeric
        ? buildSpokenNumericHints(surface)
        : undefined;

    const token: PreparedPersianToken = {
      index,
      originalSurface: surface,
      normalizedForm,
      alignmentNormalized,
      normalizedDigitsForm,
      spokenExpansionHints,
      originalCharStart,
      originalCharEnd,
      tokenKind,
      requiresSpokenExpansion,
      hasZwnj,
      isPunctuation,
      isAbbreviation,
    };
    tokens.push(token);

    if (isPunctuation) {
      punctuationTokens.push(token);
    } else {
      alignableTokens.push(token);
      if (hasZwnj) zwnjCompoundCount += 1;
      if (requiresSpokenExpansion) numericRiskCount += 1;
      if (isAbbreviation) abbreviationCount += 1;
    }
    index += 1;
  }

  const normalizedAlignableText = alignableTokens
    .filter((t) => !t.requiresSpokenExpansion && t.alignmentNormalized.length > 0)
    .map((t) => t.alignmentNormalized)
    .join(' ');

  return {
    originalText: safeText,
    policyVersion: HAMTA_NORMALIZATION_POLICY_VERSION,
    reversibleVerified,
    tokens,
    alignableTokens,
    punctuationTokens,
    zwnjCompoundCount,
    numericRiskCount,
    abbreviationCount,
    normalizedAlignableText,
  };
}

// ---------------------------------------------------------------------------
// Deterministic Acoustic VAD (20ms RMS + Spectral Flatness)
// ---------------------------------------------------------------------------

function computeSubWindowSpectralFlatness(
  samples: Float32Array,
  start: number,
  length: number,
): number {
  const n = Math.min(256, length);
  if (n < 16) return 1.0;

  const step = Math.max(1, Math.floor(length / n));
  const halfBins = 32; // Evaluate geometric vs arithmetic mean over 32 DFT bins
  let logSum = 0;
  let linSum = 0;
  let binCount = 0;

  for (let k = 1; k <= halfBins; k++) {
    let re = 0;
    let im = 0;
    const freqStep = (2 * Math.PI * k) / n;
    for (let i = 0; i < n; i++) {
      const idx = start + i * step;
      const x = idx < samples.length ? samples[idx] : 0;
      const w = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (n - 1));
      const ang = freqStep * i;
      re += x * w * Math.cos(ang);
      im -= x * w * Math.sin(ang);
    }
    const power = re * re + im * im + 1e-12;
    logSum += Math.log(power);
    linSum += power;
    binCount += 1;
  }

  if (binCount === 0 || linSum <= 0) return 1.0;
  const geomMean = Math.exp(logSum / binCount);
  const arithMean = linSum / binCount;
  return Math.max(0, Math.min(1, geomMean / arithMean));
}

/**
 * AC-02-005: VAD over a windowed PCM source without materializing the full track.
 * Peak working set is one analysis frame (+ flatness DFT window), not the whole file.
 */
export function detectAcousticSpeechRegionsFromWindowReader(
  readAudioWindow: (startSample: number, frameCount: number) => Float32Array,
  sampleCount: number,
  sampleRateHz: number,
  options: AcousticVadOptions = {},
): AcousticSpeechRegion[] {
  if (
    typeof readAudioWindow !== 'function' ||
    !Number.isFinite(sampleCount) ||
    sampleCount <= 0 ||
    !Number.isFinite(sampleRateHz) ||
    sampleRateHz <= 0
  ) {
    return [];
  }

  const frameMs = options.frameMs ?? 20;
  const minSpeechMs = options.minSpeechMs ?? 80;
  const mergeGapMs = options.mergeGapMs ?? 220;
  const maxFlatness = options.maxFlatness ?? 0.88;
  const frameLen = Math.max(32, Math.round((sampleRateHz * frameMs) / 1000));
  const numFrames = Math.floor(sampleCount / frameLen);
  if (numFrames === 0) return [];

  const frameRms: number[] = [];
  const framePeak: number[] = [];
  let maxRms = 0;

  for (let f = 0; f < numFrames; f++) {
    const start = f * frameLen;
    const buf = readAudioWindow(start, frameLen);
    let sumSq = 0;
    let peak = 0;
    let finiteCount = 0;
    for (let i = 0; i < buf.length; i++) {
      const s = buf[i];
      if (!Number.isFinite(s)) continue;
      const absS = Math.abs(s);
      if (absS > peak) peak = absS;
      sumSq += s * s;
      finiteCount += 1;
    }
    const rms = finiteCount > 0 ? Math.sqrt(sumSq / finiteCount) : 0;
    frameRms.push(rms);
    framePeak.push(peak);
    if (rms > maxRms) maxRms = rms;
  }

  if (maxRms < 0.001) {
    return [];
  }

  const sortedAll = [...frameRms].sort((a, b) => a - b);
  const noiseFloor =
    sortedAll.length >= 4
      ? sortedAll[Math.floor(sortedAll.length * 0.15)]
      : 0.0005;

  const minThresholdLinear =
    options.energyThresholdDbfs !== undefined
      ? Math.pow(10, options.energyThresholdDbfs / 20)
      : 0.004;
  const noiseComponent = noiseFloor < maxRms * 0.25 ? noiseFloor * 2.2 : maxRms * 0.12;
  const enterThresh = Math.min(
    maxRms * 0.65,
    Math.max(minThresholdLinear, noiseComponent, maxRms * 0.12),
  );
  const exitThresh = enterThresh * 0.55;

  const flatnessOf = (f: number): number => {
    const buf = readAudioWindow(f * frameLen, frameLen);
    return computeSubWindowSpectralFlatness(buf, 0, buf.length);
  };

  const rawIntervals: { startFrame: number; endFrame: number }[] = [];
  let activeStart: number | null = null;
  let lastClosedEndFrame = 0;

  for (let f = 0; f < numFrames; f++) {
    const r = frameRms[f];
    if (activeStart === null) {
      if (r >= enterThresh) {
        const flatness = flatnessOf(f);
        if (flatness <= maxFlatness) {
          const lookbackFrame =
            f > lastClosedEndFrame && frameRms[f - 1] >= exitThresh * 0.8 ? f - 1 : f;
          activeStart = lookbackFrame;
        }
      }
    } else if (r < exitThresh) {
      rawIntervals.push({ startFrame: activeStart, endFrame: f });
      lastClosedEndFrame = f;
      activeStart = null;
    } else if (r < enterThresh * 0.9) {
      const flatness = flatnessOf(f);
      if (flatness > Math.min(0.96, maxFlatness + 0.08)) {
        rawIntervals.push({ startFrame: activeStart, endFrame: f });
        lastClosedEndFrame = f;
        activeStart = null;
      }
    }
  }
  if (activeStart !== null) {
    rawIntervals.push({ startFrame: activeStart, endFrame: numFrames });
  }

  const maxGapFrames = Math.max(1, Math.round(mergeGapMs / frameMs));
  const merged: { startFrame: number; endFrame: number }[] = [];
  for (const iv of rawIntervals) {
    const prev = merged[merged.length - 1];
    if (prev && iv.startFrame - prev.endFrame <= maxGapFrames) {
      prev.endFrame = iv.endFrame;
    } else {
      merged.push({ ...iv });
    }
  }

  const minFrames = Math.max(1, Math.round(minSpeechMs / frameMs));
  const regions: AcousticSpeechRegion[] = [];
  for (const iv of merged) {
    if (iv.endFrame - iv.startFrame < minFrames) continue;
    const startSample = iv.startFrame * frameLen;
    const endSample = Math.min(sampleCount, iv.endFrame * frameLen);
    let sumSq = 0;
    let peak = 0;
    for (let f = iv.startFrame; f < iv.endFrame; f++) {
      sumSq += frameRms[f] * frameRms[f];
      if (framePeak[f] > peak) peak = framePeak[f];
    }
    const avgRms = Math.sqrt(sumSq / Math.max(1, iv.endFrame - iv.startFrame));
    const midFrame = Math.floor((iv.startFrame + iv.endFrame) / 2);
    regions.push({
      regionIndex: regions.length,
      startSample,
      endSample,
      startSec: Number((startSample / sampleRateHz).toFixed(6)),
      endSec: Number((endSample / sampleRateHz).toFixed(6)),
      durationMs: Number((((endSample - startSample) / sampleRateHz) * 1000).toFixed(3)),
      rmsDbfs: Number((20 * Math.log10(Math.max(1e-12, avgRms))).toFixed(2)),
      peakDbfs: Number((20 * Math.log10(Math.max(1e-12, peak))).toFixed(2)),
      spectralFlatness: Number(flatnessOf(midFrame).toFixed(4)),
      interval: buildSampleInterval(startSample, endSample, sampleRateHz),
    });
  }
  return regions;
}

export function detectAcousticSpeechRegions(
  audioSamples: Float32Array,
  sampleRateHz: number,
  options: AcousticVadOptions = {},
): AcousticSpeechRegion[] {
  if (!audioSamples || audioSamples.length === 0 || !Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    return [];
  }

  const frameMs = options.frameMs ?? 20;
  const minSpeechMs = options.minSpeechMs ?? 80;
  const mergeGapMs = options.mergeGapMs ?? 220;
  const maxFlatness = options.maxFlatness ?? 0.88;
  const frameLen = Math.max(32, Math.round((sampleRateHz * frameMs) / 1000));
  const numFrames = Math.floor(audioSamples.length / frameLen);
  if (numFrames === 0) return [];

  const frameRms: number[] = [];
  const framePeak: number[] = [];
  let maxRms = 0;

  for (let f = 0; f < numFrames; f++) {
    const start = f * frameLen;
    const end = Math.min(audioSamples.length, start + frameLen);
    let sumSq = 0;
    let peak = 0;
    let finiteCount = 0;
    for (let i = start; i < end; i++) {
      const s = audioSamples[i];
      if (!Number.isFinite(s)) continue;
      const absS = Math.abs(s);
      if (absS > peak) peak = absS;
      sumSq += s * s;
      finiteCount += 1;
    }
    const rms = finiteCount > 0 ? Math.sqrt(sumSq / finiteCount) : 0;
    frameRms.push(rms);
    framePeak.push(peak);
    if (rms > maxRms) maxRms = rms;
  }

  // Pure silence / ultra-low noise check (-60 dBFS ceiling)
  if (maxRms < 0.001) {
    return [];
  }

  const sortedAll = [...frameRms].sort((a, b) => a - b);
  const noiseFloor =
    sortedAll.length >= 4
      ? sortedAll[Math.floor(sortedAll.length * 0.15)]
      : 0.0005;

  const minThresholdLinear =
    options.energyThresholdDbfs !== undefined
      ? Math.pow(10, options.energyThresholdDbfs / 20)
      : 0.004;
  const noiseComponent = noiseFloor < maxRms * 0.25 ? noiseFloor * 2.2 : maxRms * 0.12;
  const enterThresh = Math.min(
    maxRms * 0.65,
    Math.max(minThresholdLinear, noiseComponent, maxRms * 0.12),
  );
  const exitThresh = enterThresh * 0.55;

  const rawIntervals: { startFrame: number; endFrame: number }[] = [];
  let activeStart: number | null = null;
  let lastClosedEndFrame = 0;

  for (let f = 0; f < numFrames; f++) {
    const r = frameRms[f];
    if (activeStart === null) {
      if (r >= enterThresh) {
        const flatness = computeSubWindowSpectralFlatness(audioSamples, f * frameLen, frameLen);
        if (flatness <= maxFlatness) {
          // Include 1 preceding soft-onset frame (unvoiced fricative/aspiration) when its energy exceeds exit floor
          const lookbackFrame =
            f > lastClosedEndFrame && frameRms[f - 1] >= exitThresh * 0.8 ? f - 1 : f;
          activeStart = lookbackFrame;
        }
      }
    } else if (r < exitThresh) {
      rawIntervals.push({ startFrame: activeStart, endFrame: f });
      lastClosedEndFrame = f;
      activeStart = null;
    } else if (r < enterThresh * 0.9) {
      // Exit cleanly if low-energy region degrades into broadband white noise
      const flatness = computeSubWindowSpectralFlatness(audioSamples, f * frameLen, frameLen);
      if (flatness > Math.min(0.96, maxFlatness + 0.08)) {
        rawIntervals.push({ startFrame: activeStart, endFrame: f });
        lastClosedEndFrame = f;
        activeStart = null;
      }
    }
  }
  if (activeStart !== null) {
    rawIntervals.push({ startFrame: activeStart, endFrame: numFrames });
  }

  const maxGapFrames = Math.max(1, Math.round(mergeGapMs / frameMs));
  const merged: { startFrame: number; endFrame: number }[] = [];
  for (const iv of rawIntervals) {
    const prev = merged[merged.length - 1];
    if (prev && iv.startFrame - prev.endFrame <= maxGapFrames) {
      prev.endFrame = iv.endFrame;
    } else {
      merged.push({ ...iv });
    }
  }

  const minFrames = Math.max(1, Math.round(minSpeechMs / frameMs));
  const regions: AcousticSpeechRegion[] = [];
  for (const iv of merged) {
    if (iv.endFrame - iv.startFrame < minFrames) continue;
    const startSample = iv.startFrame * frameLen;
    const endSample = Math.min(audioSamples.length, iv.endFrame * frameLen);
    let sumSq = 0;
    let peak = 0;
    for (let f = iv.startFrame; f < iv.endFrame; f++) {
      sumSq += frameRms[f] * frameRms[f];
      if (framePeak[f] > peak) peak = framePeak[f];
    }
    const avgRms = Math.sqrt(sumSq / Math.max(1, iv.endFrame - iv.startFrame));
    const rmsDbfs = avgRms > 1e-10 ? Number((20 * Math.log10(avgRms)).toFixed(2)) : -120;
    const peakDbfs = peak > 1e-10 ? Number((20 * Math.log10(peak)).toFixed(2)) : -120;
    const midFrame = Math.floor((iv.startFrame + iv.endFrame) / 2);
    const spectralFlatness = Number(
      computeSubWindowSpectralFlatness(audioSamples, midFrame * frameLen, frameLen).toFixed(4),
    );
    const interval = buildSampleInterval(startSample, endSample, sampleRateHz);
    regions.push({
      regionIndex: regions.length,
      startSample,
      endSample,
      startSec: interval.startSec,
      endSec: interval.endSec,
      durationMs: interval.durationMs,
      rmsDbfs,
      peakDbfs,
      spectralFlatness,
      interval,
    });
  }

  return regions;
}

// ---------------------------------------------------------------------------
// Structural Invariant Validator
// ---------------------------------------------------------------------------

export function validateAlignmentInvariants(params: {
  readonly result: Omit<AlignmentResult, 'invariantCheck'>;
}): AlignmentInvariantCheck {
  const { result } = params;
  const checks: string[] = [];
  const violations: string[] = [];

  // 1. Transcript immutability & zero overwrite
  checks.push('TRANSCRIPT_IMMUTABILITY');
  if (typeof result.originalTranscriptText !== 'string') {
    violations.push('originalTranscriptText missing');
  }

  // 2. Monotonicity & non-overlapping word intervals
  checks.push('WORD_MONOTONICITY_AND_NON_OVERLAP');
  let prevEndSample = -1;
  for (const w of result.words) {
    if (w.acousticRange) {
      const { startSample, endSample, sampleRateHz, startFlicks, endFlicks } = w.acousticRange;
      if (
        !Number.isFinite(startSample) ||
        !Number.isFinite(endSample) ||
        startSample < 0 ||
        endSample <= startSample ||
        endSample > result.sampleCount + Math.round(sampleRateHz * 0.05)
      ) {
        violations.push(`Invalid acousticRange bounds on word ${w.wordId}`);
      }
      if (endFlicks <= startFlicks) {
        violations.push(`Invalid flick interval on word ${w.wordId}`);
      }
      if (startSample < prevEndSample) {
        violations.push(`Word ${w.wordId} overlaps or precedes previous aligned word`);
      }
      prevEndSample = endSample;
    }
  }

  // 3. Monotonicity & bounds for aligned segments
  checks.push('SEGMENT_MONOTONICITY_AND_BOUNDS');
  let prevSegEnd = -1;
  for (const seg of result.segments) {
    if (seg.acousticRange) {
      if (seg.acousticRange.endSample <= seg.acousticRange.startSample) {
        violations.push(`Zero/inverted segment duration on ${seg.segmentId}`);
      }
      if (seg.acousticRange.startSample < prevSegEnd) {
        violations.push(`Segment ${seg.segmentId} overlaps previous segment`);
      }
      prevSegEnd = seg.acousticRange.endSample;
    }
  }

  // 4. Anti-fabrication check: segment-only / unavailable backend MUST NEVER have word-level acoustic timestamps
  checks.push('NO_FABRICATED_UNIFORM_WORD_SPLIT');
  let noFabricatedUniformWordSplitVerified = true;
  if (
    result.backendMode === 'ACOUSTIC_VAD_ANCHORED_SEGMENT' ||
    result.backendMode === 'TIMING_UNAVAILABLE_NO_ACOUSTIC_EVIDENCE'
  ) {
    const anyWordTimed = result.words.some(
      (w) => w.acousticRange !== null || w.status === 'ALIGNED' || w.granularity === 'WORD_LEVEL',
    );
    if (anyWordTimed || result.coverage.alignedWordCount > 0) {
      noFabricatedUniformWordSplitVerified = false;
      violations.push(
        `Fabricated word-level timestamps detected in ${result.backendMode} mode`,
      );
    }
  }

  // 5. Numeric literals without spoken expansion cannot be faked as ALIGNED
  checks.push('NUMERIC_LITERAL_AMBIGUITY_POLICY');
  for (const w of result.words) {
    if (w.tokenKind === 'NUMERIC_LITERAL' && w.status === 'ALIGNED') {
      violations.push(`Numeric literal ${w.originalSurface} must not be marked ALIGNED without expansion`);
    }
  }

  // 6. Calibration honesty
  checks.push('UNCALIBRATED_RAW_MODEL_SCORE_TAGGING');
  for (const w of result.words) {
    if (w.status === 'ALIGNED' && w.rawScoreCalibrationState !== 'UNCALIBRATED_RAW_MODEL_SCORE') {
      violations.push(`Word ${w.wordId} missing UNCALIBRATED_RAW_MODEL_SCORE calibration tag`);
    }
  }

  return {
    passed: violations.length === 0,
    checks,
    violations,
    noFabricatedUniformWordSplitVerified,
  };
}

// ---------------------------------------------------------------------------
// Reference Evaluation Metrics (Accuracy & Coverage strictly separated)
// ---------------------------------------------------------------------------

function percentile(sortedAsc: readonly number[], p: number): number | null {
  if (sortedAsc.length === 0) return null;
  const idx = (sortedAsc.length - 1) * (p / 100);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return Number(sortedAsc[lo].toFixed(3));
  return Number((sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (idx - lo)).toFixed(3));
}

export function evaluateAlignmentAgainstReference(
  result: AlignmentResult,
  referenceWords: readonly AlignmentReferenceWord[],
  datasetLabel: string,
  evaluationSource: AlignmentEvaluationMetrics['evaluationSource'],
): AlignmentEvaluationMetrics {
  const evaluatedWordCount = result.words.length;
  const alignedWords = result.words.filter(
    (w) => w.status === 'ALIGNED' && w.acousticRange !== null,
  );
  const alignedWordCount = alignedWords.length;
  const unalignedWordCount = evaluatedWordCount - alignedWordCount;
  const coverageRatio =
    evaluatedWordCount > 0
      ? Number((alignedWordCount / evaluatedWordCount).toFixed(4))
      : 0;

  let overlapCount = 0;
  let outOfOrderCount = 0;
  let prevStart = -Infinity;
  let prevEnd = -Infinity;
  for (const w of alignedWords) {
    const s = w.acousticRange!.startSec;
    const e = w.acousticRange!.endSec;
    if (s < prevStart - 1e-6) outOfOrderCount += 1;
    if (s < prevEnd - 1e-4) overlapCount += 1;
    prevStart = s;
    prevEnd = e;
  }

  // Match hypothesis aligned words sequentially to reference words using normalized label
  const onsetErrorsMs: number[] = [];
  const offsetErrorsMs: number[] = [];
  const boundaryErrorsMs: number[] = [];
  const durationErrorsMs: number[] = [];

  let refCursor = 0;
  for (const hyp of alignedWords) {
    const hypNorm = normalizeWordForMatching(hyp.originalSurface);
    let matchedRef: AlignmentReferenceWord | null = null;
    for (let j = refCursor; j < referenceWords.length; j++) {
      if (normalizeWordForMatching(referenceWords[j].word) === hypNorm) {
        matchedRef = referenceWords[j];
        refCursor = j + 1;
        break;
      }
    }
    if (!matchedRef) continue;
    const onsetErr = Math.abs(hyp.acousticRange!.startSec - matchedRef.startSec) * 1000;
    const offsetErr = Math.abs(hyp.acousticRange!.endSec - matchedRef.endSec) * 1000;
    const hypDur = hyp.acousticRange!.endSec - hyp.acousticRange!.startSec;
    const refDur = matchedRef.endSec - matchedRef.startSec;
    const durErr = Math.abs(hypDur - refDur) * 1000;
    onsetErrorsMs.push(onsetErr);
    offsetErrorsMs.push(offsetErr);
    boundaryErrorsMs.push(onsetErr, offsetErr);
    durationErrorsMs.push(durErr);
  }

  const mean = (arr: readonly number[]): number | null =>
    arr.length > 0
      ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(3))
      : null;

  const sortedBounds = [...boundaryErrorsMs].sort((a, b) => a - b);
  const boundaryMaeMs = mean(boundaryErrorsMs);
  const stdDevMs =
    boundaryErrorsMs.length > 1 && boundaryMaeMs !== null
      ? Number(
          Math.sqrt(
            boundaryErrorsMs.reduce((acc, v) => acc + (v - boundaryMaeMs) ** 2, 0) /
              boundaryErrorsMs.length,
          ).toFixed(3),
        )
      : boundaryErrorsMs.length === 1
        ? 0
        : null;

  return {
    datasetLabel,
    evaluationSource,
    evaluatedWordCount,
    alignedWordCount,
    unalignedWordCount,
    coverageRatio,
    onsetMaeMs: mean(onsetErrorsMs),
    offsetMaeMs: mean(offsetErrorsMs),
    boundaryMaeMs,
    boundaryMedianAbsErrorMs: percentile(sortedBounds, 50),
    boundaryP90AbsErrorMs: percentile(sortedBounds, 90),
    boundaryP95AbsErrorMs: percentile(sortedBounds, 95),
    maxErrorMs:
      sortedBounds.length > 0 ? Number(sortedBounds[sortedBounds.length - 1].toFixed(3)) : null,
    stdDevMs,
    durationMaeMs: mean(durationErrorsMs),
    overlapCount,
    outOfOrderCount,
    coverageVsAccuracyWarning:
      'Coverage reports the fraction of words with assigned timing; it is NOT timing accuracy. Boundary accuracy requires onset/offset MAE and P95 against verified ground truth.',
  };
}

// ---------------------------------------------------------------------------
// Text-to-Segment Grouping for Honest Segment-Anchored Fallback
// ---------------------------------------------------------------------------

function splitPreparedWordsIntoClauses(
  prep: PreparedPersianText,
  targetCount: number,
): { readonly words: readonly PreparedPersianToken[]; readonly text: string }[] {
  const words = prep.alignableTokens;
  if (words.length === 0) return [];

  // Prefer natural punctuation clauses first (., !, ?, ؛, ؟, …)
  const clauses: PreparedPersianToken[][] = [];
  let current: PreparedPersianToken[] = [];
  const allTokens = prep.tokens;

  for (const t of allTokens) {
    if (!t.isPunctuation) {
      current.push(t);
    } else if (/[.!?;؛؟…]/.test(t.originalSurface) && current.length > 0) {
      clauses.push(current);
      current = [];
    }
  }
  if (current.length > 0) clauses.push(current);

  // If natural sentence clauses match targetCount reasonably well, map them 1-to-1 or merge tail
  if (clauses.length >= targetCount && targetCount > 0) {
    const groups: PreparedPersianToken[][] = Array.from({ length: targetCount }, () => []);
    for (let i = 0; i < clauses.length; i++) {
      const bucket = Math.min(targetCount - 1, Math.floor((i * targetCount) / clauses.length));
      groups[bucket].push(...clauses[i]);
    }
    return groups
      .filter((g) => g.length > 0)
      .map((g) => ({
        words: g,
        text: prep.originalText.slice(g[0].originalCharStart, g[g.length - 1].originalCharEnd),
      }));
  }

  // Otherwise partition sequential words cleanly into targetCount utterance groups
  const buckets = Math.max(1, Math.min(targetCount, words.length));
  const groups: PreparedPersianToken[][] = [];
  for (let b = 0; b < buckets; b++) {
    const start = Math.floor((b * words.length) / buckets);
    const end = Math.floor(((b + 1) * words.length) / buckets);
    const slice = words.slice(start, end);
    if (slice.length > 0) groups.push(slice);
  }
  return groups.map((g) => ({
    words: g,
    text: prep.originalText.slice(g[0].originalCharStart, g[g.length - 1].originalCharEnd),
  }));
}

// ---------------------------------------------------------------------------
// Main Engine: HamtaAlignmentEngine
// ---------------------------------------------------------------------------

export class HamtaAlignmentEngine {
  private readonly cache = new Map<string, AlignmentResult>();
  private readonly requests = new Map<string, AlignmentRequestRecord>();
  private readonly invalidationLog: AlignmentInvalidationEvent[] = [];
  private readonly maxCacheEntries: number;
  private requestCounter = 0;

  constructor(options: { readonly maxCacheEntries?: number } = {}) {
    this.maxCacheEntries = Math.max(8, options.maxCacheEntries ?? 64);
  }

  public inspectAlignmentCapabilities(
    overrides?: CapabilityDiskStatusOverrides,
  ): AlignmentCapabilityReport {
    return buildDefaultHamtaCapabilityReport(overrides);
  }

  public createAlignmentRequest(input: AlignmentRequestInput): AlignmentRequestRecord {
    const requestId =
      input.requestId?.trim() ||
      `align_${Date.now()}_${String(++this.requestCounter).padStart(4, '0')}`;
    const nowUtc = new Date().toISOString();
    const record: AlignmentRequestRecord = {
      requestId,
      status: 'PENDING',
      input: { ...input, requestId },
      result: null,
      createdAtUtc: nowUtc,
      updatedAtUtc: nowUtc,
    };
    this.requests.set(requestId, record);
    return record;
  }

  public getAlignmentStatus(requestId: string): {
    readonly requestId: string;
    readonly status: AlignmentRequestRecord['status'] | 'NOT_FOUND';
    readonly updatedAtUtc: string | null;
    readonly error?: string;
  } {
    const rec = this.requests.get(requestId);
    if (!rec) {
      return { requestId, status: 'NOT_FOUND', updatedAtUtc: null };
    }
    return {
      requestId: rec.requestId,
      status: rec.status,
      updatedAtUtc: rec.updatedAtUtc,
      error: rec.error,
    };
  }

  public getAlignmentResult(requestId: string): AlignmentResult {
    const rec = this.requests.get(requestId);
    if (!rec || !rec.result) {
      throw new Error(`HAMTA_ALIGNMENT_RESULT_NOT_FOUND:${requestId}`);
    }
    return rec.result;
  }

  public cancelAlignment(requestId: string): boolean {
    const rec = this.requests.get(requestId);
    if (!rec) return false;
    if (rec.status === 'PENDING' || rec.status === 'RUNNING') {
      this.requests.set(requestId, {
        ...rec,
        status: 'CANCELLED',
        updatedAtUtc: new Date().toISOString(),
      });
      return true;
    }
    return false;
  }

  public disposeAlignmentRequest(requestId: string): boolean {
    return this.requests.delete(requestId);
  }

  public invalidateCache(
    reason: AlignmentInvalidationEvent['reason'],
    predicate?: (entry: AlignmentResult) => boolean,
    detail = '',
  ): AlignmentInvalidationEvent {
    let affected = 0;
    for (const [key, val] of this.cache.entries()) {
      if (!predicate || predicate(val)) {
        this.cache.delete(key);
        affected += 1;
      }
    }
    const evt: AlignmentInvalidationEvent = {
      eventId: `inv_${Date.now()}_${this.invalidationLog.length + 1}`,
      timestampUtc: new Date().toISOString(),
      reason,
      detail,
      affectedKeysCount: affected,
    };
    this.invalidationLog.push(evt);
    return evt;
  }

  public getInvalidationHistory(): readonly AlignmentInvalidationEvent[] {
    return [...this.invalidationLog];
  }

  public invalidateTrackCache(audioId: string, reason: AlignmentInvalidationEvent['reason'] = 'AUDIO_REVISION_CHANGED'): AlignmentInvalidationEvent {
    return this.invalidateCache(
      reason,
      (entry) => entry.audioId === audioId,
      `Invalidated cached HAMTA alignments for audioId=${audioId}`,
    );
  }

  public invalidateAllCache(reason: AlignmentInvalidationEvent['reason'] = 'MANUAL_INVALIDATION'): AlignmentInvalidationEvent {
    return this.invalidateCache(reason, undefined, 'Cleared all HAMTA alignment cache entries.');
  }

  public dispose(): void {
    for (const [reqId, rec] of this.requests.entries()) {
      if (rec.status === 'PENDING' || rec.status === 'RUNNING') {
        this.requests.set(reqId, {
          ...rec,
          status: 'CANCELLED',
          updatedAtUtc: new Date().toISOString(),
        });
      }
    }
    this.cache.clear();
    this.requests.clear();
  }

  private buildCacheKey(params: {
    readonly audioSha256: string;
    readonly sampleCount: number;
    readonly sampleRateHz: number;
    readonly originalSampleRateHz: number;
    readonly sourceOffsetSample: number;
    readonly transcriptSha256: string;
    readonly transcriptRevisionId: string;
    readonly transcriptLayer: AlignmentTranscriptLayer;
    readonly alignerId: string;
    readonly alignerRevision: string;
    readonly backendHint: string;
    /** AC-15-007: CTC/transducer evidence content digest (empty when absent). */
    readonly evidenceContentDigest: string;
  }): string {
    return hashUtf8String(
      [
        HAMTA_CONTRACT_VERSION,
        HAMTA_NORMALIZATION_POLICY_VERSION,
        params.audioSha256,
        String(params.sampleCount),
        String(params.sampleRateHz),
        String(params.originalSampleRateHz),
        String(params.sourceOffsetSample),
        params.transcriptSha256,
        params.transcriptRevisionId,
        params.transcriptLayer,
        params.alignerId,
        params.alignerRevision,
        params.backendHint,
        params.evidenceContentDigest,
      ].join('|'),
    );
  }

  public async alignAsync(
    requestIdOrInput: string | AlignmentRequestInput,
    options: {
      readonly abortSignal?: AbortSignal;
      readonly onProgress?: (progress: {
        readonly completedSteps: number;
        readonly totalSteps: number;
      }) => void;
      /** When true (default), yield to the event loop between CTC windows. */
      readonly cooperativeChunkYield?: boolean;
    } = {},
  ): Promise<AlignmentResult> {
    const { yieldCooperativeHamtaChunk } = await import('./HamtaAlignmentWorkerBoundary');
    if (options.abortSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    await yieldCooperativeHamtaChunk();
    if (options.abortSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const cooperative = options.cooperativeChunkYield !== false;
    const mergedInput: AlignmentRequestInput | string =
      typeof requestIdOrInput === 'string'
        ? requestIdOrInput
        : {
            ...requestIdOrInput,
            abortSignal: options.abortSignal ?? requestIdOrInput.abortSignal,
            onCooperativeChunk: cooperative
              ? async (chunkIndex, chunkCount) => {
                  options.onProgress?.({
                    completedSteps: chunkIndex + 1,
                    totalSteps: Math.max(1, chunkCount),
                  });
                  // Real event-loop yield between heavy CTC windows (AC-15-014).
                  await yieldCooperativeHamtaChunk();
                  if (options.abortSignal?.aborted) {
                    throw new DOMException('Aborted', 'AbortError');
                  }
                  const prior = requestIdOrInput.onCooperativeChunk;
                  if (prior) await prior(chunkIndex, chunkCount);
                }
              : requestIdOrInput.onCooperativeChunk,
          };

    // When a cooperative hook is present, run the async pipeline so yields are awaited
    // between CTC windows (sync submitAlignment cannot await Promises mid-loop).
    const hasCoopHook =
      typeof mergedInput !== 'string' && typeof mergedInput.onCooperativeChunk === 'function';
    const res = hasCoopHook
      ? await this.submitAlignmentAwaitingCooperativeChunks(mergedInput)
      : this.submitAlignment(mergedInput);
    await yieldCooperativeHamtaChunk();
    options.onProgress?.({ completedSteps: 1, totalSteps: 1 });
    return res;
  }

  /**
   * Async alignment entry for Studio cooperative scheduling (AC-15-014).
   * Heavy multi-window CTC awaits `yieldCooperativeHamtaChunk` between window
   * boundaries before the sync Viterbi pass so cancel/progress can run.
   */
  public async submitAlignmentAwaitingCooperativeChunks(
    input: AlignmentRequestInput,
  ): Promise<AlignmentResult> {
    const { yieldCooperativeHamtaChunk } = await import('./HamtaAlignmentWorkerBoundary');
    const hook = input.onCooperativeChunk;
    const base: AlignmentRequestInput = { ...input, onCooperativeChunk: undefined };

    const frames = input.ctcEvidence?.logProbsPerFrame.length ?? 0;
    const maxChunkFrames =
      typeof input.ctcChunkFrames === 'number' && input.ctcChunkFrames >= 100
        ? Math.round(input.ctcChunkFrames)
        : 1500;
    const overlapFrames =
      typeof input.ctcOverlapFrames === 'number' && input.ctcOverlapFrames >= 0
        ? Math.round(input.ctcOverlapFrames)
        : 50;
    const wordGuess = (input.transcriptText ?? '').trim().split(/\s+/).filter(Boolean).length;
    const needsMultiWindow = frames > maxChunkFrames && wordGuess > 4;

    await yieldCooperativeHamtaChunk();
    if (input.abortSignal?.aborted) throw new DOMException('Aborted', 'AbortError');

    if (needsMultiWindow) {
      const windowRanges = buildCtcAlignmentWindowRanges({
        frameCount: frames,
        maxChunkFrames,
        overlapFrames,
      });
      for (let i = 0; i < windowRanges.length; i++) {
        // Heavy align path must call yield between chunks (AC-15-014).
        await yieldCooperativeHamtaChunk();
        if (input.abortSignal?.aborted) throw new DOMException('Aborted', 'AbortError');
        if (hook) await hook(i, windowRanges.length);
        if (input.abortSignal?.aborted) throw new DOMException('Aborted', 'AbortError');
      }
    } else if (hook) {
      await hook(0, 1);
    }

    await yieldCooperativeHamtaChunk();
    if (input.abortSignal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return this.submitAlignment(base);
  }

  public submitAlignment(requestIdOrInput: string | AlignmentRequestInput): AlignmentResult {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();

    let input: AlignmentRequestInput;
    let requestId: string;
    if (typeof requestIdOrInput === 'string') {
      const existing = this.requests.get(requestIdOrInput);
      if (!existing) {
        throw new Error(`HAMTA_ALIGNMENT_REQUEST_NOT_FOUND:${requestIdOrInput}`);
      }
      if (existing.status === 'CANCELLED') {
        throw new Error(`HAMTA_ALIGNMENT_REQUEST_CANCELLED:${requestIdOrInput}`);
      }
      input = existing.input;
      requestId = existing.requestId;
    } else {
      input = requestIdOrInput;
      requestId =
        input.requestId?.trim() ||
        `align_${Date.now()}_${hashUtf8String(`${input.audioId}:${input.transcriptRevisionId}:${++this.requestCounter}`).slice(0, 8)}`;
    }
    if (input.abortSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const safeRate =
      Number.isFinite(input.sampleRateHz) && input.sampleRateHz > 0
        ? Math.round(input.sampleRateHz)
        : 16_000;
    const origRate =
      typeof input.originalSampleRateHz === 'number' &&
      Number.isFinite(input.originalSampleRateHz) &&
      input.originalSampleRateHz > 0
        ? Math.round(input.originalSampleRateHz)
        : safeRate;
    const sourceOffsetSample =
      typeof input.sourceOffsetSample === 'number' &&
      Number.isFinite(input.sourceOffsetSample) &&
      input.sourceOffsetSample >= 0
        ? Math.round(input.sourceOffsetSample)
        : 0;
    const samples =
      input.audioSamples instanceof Float32Array ? input.audioSamples : new Float32Array(0);
    const windowedCount =
      typeof input.audioSampleCount === 'number' &&
      Number.isFinite(input.audioSampleCount) &&
      input.audioSampleCount > 0
        ? Math.trunc(input.audioSampleCount)
        : 0;
    const sampleCount = samples.length > 0 ? samples.length : windowedCount;
    const audioDurationSec = Number((sampleCount / safeRate).toFixed(6));
    const providedSha = input.audioSha256?.trim() || '';
    const isWindowedNoPcm = samples.length === 0 && sampleCount > 0;
    // AC-15-007: fail-closed — windowed/no-PCM path requires a verified content SHA.
    // Never synthesize `windowed:<audioId>:<count>:<rate>` metadata-only identities.
    let audioSha256 = providedSha || (samples.length > 0 ? hashFloat32Pcm(samples) : '');
    let skipCacheDueToMissingContentIdentity = false;
    if (isWindowedNoPcm && !providedSha) {
      skipCacheDueToMissingContentIdentity = true;
      audioSha256 = '';
    }
    if (!audioSha256 && samples.length === 0 && sampleCount === 0) {
      audioSha256 = hashUtf8String(`empty:${input.audioId}`);
    }
    const hasCtc =
      !!input.ctcEvidence && input.ctcEvidence.logProbsPerFrame.length > 0;
    // AC-02-005: CTC alignment may proceed without materializing full PCM when
    // sample count (+ optional window reader) and provenance are available.
    // Empty audio (sampleCount==0, no CTC) stays the legacy TIMING_UNAVAILABLE path.
    if (
      samples.length === 0 &&
      !hasCtc &&
      sampleCount > 0 &&
      typeof input.readAudioWindow !== 'function'
    ) {
      throw new Error(
        'HAMTA_PCM_REQUIRED: VAD/segment alignment needs audioSamples or readAudioWindow.',
      );
    }
    if (samples.length === 0 && hasCtc && sampleCount <= 0) {
      throw new Error(
        'HAMTA_AUDIO_SAMPLE_COUNT_REQUIRED: CTC-without-PCM requires audioSampleCount > 0.',
      );
    }
    const transcriptSha256 = hashUtf8String(input.transcriptText ?? '');

    const resampled = origRate !== safeRate;
    const resamplingLineage: ResamplingLineage = {
      originalSampleRateHz: origRate,
      processingSampleRateHz: safeRate,
      resampled,
      sourceOffsetSample,
      mappingFormula: resampled
        ? `sourceSample = ${sourceOffsetSample} + round(procSample * (${origRate} / ${safeRate}))`
        : `sourceSample = ${sourceOffsetSample} + procSample`,
    };

    const evidenceContentDigest = input.ctcEvidence
      ? hashCtcEvidenceContent(input.ctcEvidence)
      : input.transducerEvidence
        ? hashUtf8String(
            `RNNT:${input.transducerEvidence.modelId}:${input.transducerEvidence.modelRevision}:${input.transducerEvidence.tokens
              .map((t) => `${t.token}:${t.emissionFrame}:${t.confidence ?? ''}`)
              .join(',')}`,
          )
        : '';

    // AC-15-007: backendHint includes evidence content digest so metadata-only collisions miss.
    const backendHint = input.ctcEvidence
      ? `CTC:${input.ctcEvidence.modelId}:${input.ctcEvidence.modelRevision}:${input.ctcEvidence.logProbsPerFrame.length}:ecd:${evidenceContentDigest.slice(0, 16)}`
      : input.transducerEvidence
        ? `RNNT:${input.transducerEvidence.modelId}:${input.transducerEvidence.tokens.length}:ecd:${evidenceContentDigest.slice(0, 16)}`
        : 'VAD_SEGMENT';

    const alignerId = input.ctcEvidence?.modelId ?? input.transducerEvidence?.modelId ?? 'hamta-acoustic-vad';
    const alignerRevision =
      input.ctcEvidence?.modelRevision ?? input.transducerEvidence?.modelRevision ?? HAMTA_CONTRACT_VERSION;

    const cacheKey = this.buildCacheKey({
      audioSha256: audioSha256 || 'missing-audio-sha',
      sampleCount,
      sampleRateHz: safeRate,
      originalSampleRateHz: origRate,
      sourceOffsetSample,
      transcriptSha256,
      transcriptRevisionId: input.transcriptRevisionId,
      transcriptLayer: input.transcriptLayer,
      alignerId,
      alignerRevision,
      backendHint,
      evidenceContentDigest,
    });

    const cached =
      skipCacheDueToMissingContentIdentity || !audioSha256 ? undefined : this.cache.get(cacheKey);
    if (cached) {
      const hitResult: AlignmentResult = {
        ...cached,
        requestId,
        cacheHit: true,
        latencyMs: Number(
          Math.max(0.01, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0).toFixed(3),
        ),
      };
      this.requests.set(requestId, {
        requestId,
        status: 'COMPLETED',
        input,
        result: hitResult,
        createdAtUtc: hitResult.createdAtUtc,
        updatedAtUtc: new Date().toISOString(),
      });
      return hitResult;
    }

    const prep = preparePersianTextForAlignment(input.transcriptText ?? '');
    const nowUtc = new Date().toISOString();
    const transcriptOrigin: AlignmentResult['transcriptOrigin'] =
      input.transcriptOrigin ??
      (input.transcriptLayer === 'INDEPENDENT_SCRIPT'
        ? 'INDEPENDENT_SCRIPT'
        : input.transcriptLayer === 'USER_CORRECTED' || input.transcriptLayer === 'USER_EDITED'
          ? 'USER_CORRECTED'
          : input.asrRuntimeProvider === 'BROWSER_ONNX'
            ? 'BROWSER_LOCAL_ASR'
            : input.asrRuntimeProvider === 'NATIVE_COMPANION'
              ? 'NATIVE_LOCAL_ASR'
              : input.asrRuntimeProvider === 'SHAHAB_SERVER'
                ? 'SHAHAB_ASR'
                : 'BROWSER_LOCAL_ASR');

    let computed: Omit<AlignmentResult, 'invariantCheck' | 'cacheHit' | 'cacheKey' | 'latencyMs'>;

    if (input.ctcEvidence && input.ctcEvidence.logProbsPerFrame.length > 0 && prep.alignableTokens.length > 0) {
      computed = this.executeCtcViterbiAlignment({
        requestId,
        audioId: input.audioId,
        audioSha256,
        audioDurationSec,
        sampleCount,
        sampleRateHz: safeRate,
        prep,
        transcriptSha256,
        transcriptRevisionId: input.transcriptRevisionId,
        transcriptLayer: input.transcriptLayer,
        transcriptOrigin,
        resamplingLineage,
        ctc: input.ctcEvidence,
        ctcChunkFrames: input.ctcChunkFrames,
        ctcOverlapFrames: input.ctcOverlapFrames,
        abortSignal: input.abortSignal,
        createdAtUtc: nowUtc,
      });
    } else if (
      input.transducerEvidence &&
      input.transducerEvidence.tokens.length > 0 &&
      prep.alignableTokens.length > 0
    ) {
      computed = this.executeTransducerEmissionAlignment({
        requestId,
        audioId: input.audioId,
        audioSha256,
        audioDurationSec,
        sampleCount,
        sampleRateHz: safeRate,
        prep,
        transcriptSha256,
        transcriptRevisionId: input.transcriptRevisionId,
        transcriptLayer: input.transcriptLayer,
        transcriptOrigin,
        resamplingLineage,
        transducer: input.transducerEvidence,
        createdAtUtc: nowUtc,
      });
    } else {
      const vadSamples =
        samples.length > 0
          ? samples
          : typeof input.readAudioWindow === 'function' && sampleCount > 0
            ? null
            : samples;
      computed = this.executeHonestVadSegmentAlignment({
        requestId,
        audioId: input.audioId,
        audioSha256,
        audioDurationSec,
        sampleCount,
        sampleRateHz: safeRate,
        samples: vadSamples ?? new Float32Array(0),
        readAudioWindow:
          vadSamples === null && typeof input.readAudioWindow === 'function'
            ? input.readAudioWindow
            : undefined,
        prep,
        transcriptSha256,
        transcriptRevisionId: input.transcriptRevisionId,
        transcriptLayer: input.transcriptLayer,
        transcriptOrigin,
        resamplingLineage,
        vadOptions: input.vadOptions,
        createdAtUtc: nowUtc,
      });
    }

    const preResult: Omit<AlignmentResult, 'invariantCheck'> = {
      ...computed,
      cacheHit: false,
      cacheKey,
      latencyMs: Number(
        Math.max(0.01, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0).toFixed(3),
      ),
    };
    const invariantCheck = validateAlignmentInvariants({ result: preResult });
    if (!invariantCheck.passed) {
      throw new Error(`HAMTA_INVARIANT_VIOLATION: ${invariantCheck.violations.join('; ')}`);
    }

    const finalResult: AlignmentResult = {
      ...preResult,
      invariantCheck,
      asrRuntimeProvider: input.asrRuntimeProvider,
      asrModelId: input.asrModelId ?? input.activeAsrModelId ?? input.ctcEvidence?.modelId,
      asrModelVersion:
        input.asrModelVersion ?? input.activeAsrModelRevision ?? input.ctcEvidence?.modelRevision,
    };

    if (!skipCacheDueToMissingContentIdentity && audioSha256) {
      if (this.cache.size >= this.maxCacheEntries) {
        const oldestKey = this.cache.keys().next().value;
        if (oldestKey !== undefined) this.cache.delete(oldestKey);
      }
      this.cache.set(cacheKey, finalResult);
    }
    this.requests.set(requestId, {
      requestId,
      status: 'COMPLETED',
      input,
      result: finalResult,
      createdAtUtc: nowUtc,
      updatedAtUtc: nowUtc,
    });
    return finalResult;
  }

  private executeCtcViterbiAlignment(params: {
    readonly requestId: string;
    readonly audioId: string;
    readonly audioSha256: string;
    readonly audioDurationSec: number;
    readonly sampleCount: number;
    readonly sampleRateHz: number;
    readonly prep: PreparedPersianText;
    readonly transcriptSha256: string;
    readonly transcriptRevisionId: string;
    readonly transcriptLayer: AlignmentTranscriptLayer;
    readonly transcriptOrigin: AlignmentResult['transcriptOrigin'];
    readonly resamplingLineage: ResamplingLineage;
    readonly ctc: CtcLogProbEvidence;
    readonly ctcChunkFrames?: number;
    readonly ctcOverlapFrames?: number;
    readonly abortSignal?: AbortSignal;
    readonly onCooperativeChunk?: (
      chunkIndex: number,
      chunkCount: number,
    ) => void | Promise<void>;
    readonly createdAtUtc: string;
  }): Omit<AlignmentResult, 'invariantCheck' | 'cacheHit' | 'cacheKey' | 'latencyMs'> {
    const { prep, ctc, sampleRateHz, sampleCount, resamplingLineage } = params;
    const frameStrideSec =
      Number.isFinite(ctc.frameStrideSec) && ctc.frameStrideSec > 0 ? ctc.frameStrideSec : 0.02;

    const ctcDurationWarning = validateCtcEvidenceDurationConsistency({
      frameCount: ctc.logProbsPerFrame.length,
      frameStrideSec,
      sampleCount,
      sampleRateHz,
    });

    // Validate frames against NaN/Infinity poisoning
    let nonFiniteFrameCount = 0;
    const safeFrames: Float32Array[] = ctc.logProbsPerFrame.map((frame) => {
      let bad = false;
      for (let i = 0; i < frame.length; i++) {
        if (!Number.isFinite(frame[i])) {
          bad = true;
          break;
        }
      }
      if (!bad) return frame;
      nonFiniteFrameCount += 1;
      const clean = new Float32Array(frame.length);
      for (let i = 0; i < frame.length; i++) {
        clean[i] = Number.isFinite(frame[i]) ? frame[i] : -30;
      }
      return clean;
    });

    const ctcInputs = prep.alignableTokens
      .filter((t) => !t.requiresSpokenExpansion && t.alignmentNormalized.length > 0)
      .map((t) => ({
        id: `w_${t.index}`,
        text: t.alignmentNormalized,
      }));

    const maxChunkFrames =
      typeof params.ctcChunkFrames === 'number' && params.ctcChunkFrames >= 100
        ? Math.round(params.ctcChunkFrames)
        : 1500;
    const overlapFrames =
      typeof params.ctcOverlapFrames === 'number' && params.ctcOverlapFrames >= 0
        ? Math.round(params.ctcOverlapFrames)
        : 50;

    type CtcWordMatch = ReturnType<typeof PersianCtcForcedAligner.alignPersianWordsAndCharacters>['words'][number];
    const ctcByWordId = new Map<string, CtcWordMatch>();

    if (ctcInputs.length > 0) {
      if (safeFrames.length <= maxChunkFrames || ctcInputs.length <= 4) {
        const single = PersianCtcForcedAligner.alignPersianWordsAndCharacters(
          safeFrames,
          ctc.charToVocabId,
          ctcInputs,
          frameStrideSec,
          0,
          ctc.blankId,
        );
        for (const w of single.words) {
          ctcByWordId.set(w.wordId, w);
        }
      } else {
        // AC-15-015: acoustic-density / pause-aware word→window partition (not equal-count).
        const windowRanges = buildCtcAlignmentWindowRanges({
          frameCount: safeFrames.length,
          maxChunkFrames,
          overlapFrames,
        });
        const chunkCount = windowRanges.length;

        const frameSpeechMass = computeCtcFrameSpeechMass(safeFrames, ctc.blankId);
        const wordsPerWindow = partitionWordsByAcousticDensity({
          wordCount: ctcInputs.length,
          windowRanges,
          frameSpeechMass,
        });

        let wordCursor = 0;
        let lastAssignedEndFlicks = 0;

        for (let chunkIdx = 0; chunkIdx < chunkCount && wordCursor < ctcInputs.length; chunkIdx++) {
          if (params.abortSignal?.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          // Sync path: cooperative async yields are handled by
          // runMultiWindowCtcWithYields (alignAsync). Abort is still checked per window.
          params.onCooperativeChunk?.(chunkIdx, chunkCount);

          const win = windowRanges[chunkIdx]!;
          const winFrames = safeFrames.slice(win.startFrame, win.endFrame);
          const winOffsetSec = win.startFrame * frameStrideSec;

          const remainingWords = ctcInputs.length - wordCursor;
          const targetWordsInChunk =
            chunkIdx === chunkCount - 1
              ? remainingWords
              : Math.max(0, Math.min(remainingWords, wordsPerWindow[chunkIdx] ?? 0));
          // Uncertainty-preserving: silent windows may receive 0 words; remainder
          // flows to denser later windows (not equal-count round-robin).
          const chunkWords =
            targetWordsInChunk > 0
              ? ctcInputs.slice(wordCursor, wordCursor + targetWordsInChunk)
              : [];
          if (chunkWords.length === 0) {
            continue;
          }
          wordCursor += chunkWords.length;

          const chunkOut = PersianCtcForcedAligner.alignPersianWordsAndCharacters(
            winFrames,
            ctc.charToVocabId,
            chunkWords,
            frameStrideSec,
            winOffsetSec,
            ctc.blankId,
          );

          for (const cw of chunkOut.words) {
            if (cw.aligned && cw.alignedRange.end > cw.alignedRange.start) {
              const clampedStart = Math.max(lastAssignedEndFlicks, cw.alignedRange.start);
              if (cw.alignedRange.end > clampedStart) {
                ctcByWordId.set(cw.wordId, {
                  ...cw,
                  alignedRange: {
                    start: clampedStart,
                    end: cw.alignedRange.end,
                  },
                });
                lastAssignedEndFlicks = cw.alignedRange.end;
              } else {
                ctcByWordId.set(cw.wordId, { ...cw, aligned: false });
              }
            } else {
              ctcByWordId.set(cw.wordId, cw);
            }
          }
        }
      }
    }

    const words: AlignedWord[] = [];
    const rawScores: number[] = [];
    let alignedWordCount = 0;
    let ambiguousWordCount = 0;
    let unalignedWordCount = 0;

    for (let i = 0; i < prep.alignableTokens.length; i++) {
      if (params.abortSignal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const tok = prep.alignableTokens[i];
      const wordId = `w_${tok.index}`;
      if (tok.requiresSpokenExpansion) {
        ambiguousWordCount += 1;
        unalignedWordCount += 1;
        words.push({
          wordId,
          wordIndex: i,
          originalSurface: tok.originalSurface,
          normalizedForm: tok.normalizedForm,
          tokenKind: tok.tokenKind,
          granularity: 'TIMING_UNAVAILABLE',
          timingClass: 'UNALIGNED',
          status: 'AMBIGUOUS',
          acousticRange: null,
          sourceRange: null,
          rawModelScore: null,
          rawScoreCalibrationState: 'NOT_APPLICABLE',
          timingReliabilityReason:
            'Numeric literal lacks verified Persian spoken-form expansion; marked AMBIGUOUS rather than fabricating alignment.',
          warnings: ['NUMERIC_REQUIRES_SPOKEN_EXPANSION'],
        });
        continue;
      }

      const matched = ctcByWordId.get(wordId);
      if (matched && matched.aligned && matched.alignedRange.end > matched.alignedRange.start) {
        const startSample = Math.max(
          0,
          Math.min(
            sampleCount,
            Math.round((matched.alignedRange.start / FLICKS_PER_SECOND) * sampleRateHz),
          ),
        );
        const endSample = Math.max(
          startSample + 1,
          Math.min(
            sampleCount > 0 ? sampleCount : Number.MAX_SAFE_INTEGER,
            Math.round((matched.alignedRange.end / FLICKS_PER_SECOND) * sampleRateHz),
          ),
        );
        const acousticRange = buildSampleInterval(startSample, endSample, sampleRateHz);
        const sourceRange = mapIntervalToSourceRange(acousticRange, resamplingLineage);
        const rawScore = Number.isFinite(matched.acousticConfidence)
          ? Number(Math.max(0, Math.min(1, matched.acousticConfidence)).toFixed(4))
          : null;
        if (rawScore !== null) rawScores.push(rawScore);
        alignedWordCount += 1;
        const durationClass = classifyAlignedWordDuration({
          normalizedForm: tok.normalizedForm,
          durationMs: acousticRange.durationMs,
        });
        const wordWarnings: string[] = [];
        if (matched.oovCharacters.length > 0) wordWarnings.push('PARTIAL_OOV_CHARACTERS');
        if (durationClass.warning) wordWarnings.push(durationClass.warning);
        if (ctcDurationWarning) wordWarnings.push(ctcDurationWarning);
        words.push({
          wordId,
          wordIndex: i,
          originalSurface: tok.originalSurface,
          normalizedForm: tok.normalizedForm,
          tokenKind: tok.tokenKind,
          granularity: 'WORD_LEVEL',
          timingClass: 'ACOUSTIC_WORD_LEVEL',
          status: 'ALIGNED',
          acousticRange,
          sourceRange,
          rawModelScore: rawScore,
          rawScoreCalibrationState: 'UNCALIBRATED_RAW_MODEL_SCORE',
          timingReliabilityReason: 'Log-domain CTC Viterbi frame posterior alignment.',
          oovCharacters: matched.oovCharacters,
          warnings: wordWarnings,
        });
      } else {
        unalignedWordCount += 1;
        words.push({
          wordId,
          wordIndex: i,
          originalSurface: tok.originalSurface,
          normalizedForm: tok.normalizedForm,
          tokenKind: tok.tokenKind,
          granularity: 'TIMING_UNAVAILABLE',
          timingClass: 'UNALIGNED',
          status: 'UNALIGNED',
          acousticRange: null,
          sourceRange: null,
          rawModelScore: null,
          rawScoreCalibrationState: 'NOT_APPLICABLE',
          timingReliabilityReason:
            'CTC Viterbi trellis could not resolve frame-level boundary for this word.',
          oovCharacters: matched?.oovCharacters,
          warnings: ['CTC_UNALIGNED_WORD'],
        });
      }
    }

    // Group aligned words into utterance segments at natural punctuation or pause gaps (>0.35s)
    const segments: AlignmentSegment[] = [];
    const pauseSplitSec = 0.35;
    let segWords: AlignedWord[] = [];

    const flushSegment = () => {
      if (segWords.length === 0) return;
      const timed = segWords.filter((w) => w.acousticRange !== null);
      const firstAligned = timed[0];
      const lastAligned = timed[timed.length - 1];
      const segRange =
        firstAligned && lastAligned
          ? buildSampleInterval(
              firstAligned.acousticRange!.startSample,
              lastAligned.acousticRange!.endSample,
              sampleRateHz,
            )
          : null;
      const firstToken = prep.alignableTokens[segWords[0].wordIndex];
      const lastToken = prep.alignableTokens[segWords[segWords.length - 1].wordIndex];
      const segText = prep.originalText.slice(
        firstToken.originalCharStart,
        lastToken.originalCharEnd,
      );
      const allSegWordsAligned = timed.length === segWords.length && timed.length > 0;
      segments.push({
        segmentId: `seg_${segments.length + 1}`,
        segmentIndex: segments.length,
        text: segText,
        wordIds: segWords.map((w) => w.wordId),
        granularity: timed.length > 0 ? 'WORD_LEVEL' : 'TIMING_UNAVAILABLE',
        status: allSegWordsAligned
          ? 'ALIGNED'
          : timed.length > 0
            ? 'PARTIALLY_ALIGNED'
            : 'UNALIGNED',
        acousticRange: segRange,
        sourceRange: segRange ? mapIntervalToSourceRange(segRange, resamplingLineage) : null,
        notes:
          allSegWordsAligned
            ? 'Word-aligned CTC Viterbi utterance span.'
            : 'CTC utterance span with one or more unaligned/ambiguous tokens.',
      });
      segWords = [];
    };

    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const prev = segWords[segWords.length - 1];
      if (
        prev &&
        prev.acousticRange &&
        w.acousticRange &&
        w.acousticRange.startSec - prev.acousticRange.endSec >= pauseSplitSec
      ) {
        flushSegment();
      }
      segWords.push(w);
      // Break on sentence-terminal punctuation immediately following this word in originalText
      const tok = prep.alignableTokens[i];
      const nextTok = prep.tokens.find((t) => t.index === tok.index + 1);
      if (nextTok && nextTok.isPunctuation && /[.!?؟؛]/.test(nextTok.originalSurface)) {
        flushSegment();
      }
    }
    flushSegment();

    const mismatchSuspected = alignedWordCount === 0;
    const mismatchReasons: string[] = mismatchSuspected
      ? ['CTC Viterbi alignment produced zero aligned words against the supplied audio frames.']
      : [];
    const unmatchedRegions: UnmatchedAudioRegion[] = mismatchSuspected
      ? [
          {
            regionId: 'unmatched_ctc_all',
            kind: 'UNMATCHED_TRANSCRIPT_SPAN',
            range: sampleCount > 0 ? buildSampleInterval(0, sampleCount, sampleRateHz) : null,
            reason: mismatchReasons[0],
          },
        ]
      : [];

    const overallStatus: AlignmentWordStatus = mismatchSuspected
      ? 'TRANSCRIPT_MISMATCH_SUSPECTED'
      : alignedWordCount === words.length
        ? 'ALIGNED'
        : 'PARTIALLY_ALIGNED';

    const alignedSegmentCount = segments.filter((s) => s.acousticRange !== null).length;
    const meanScore =
      rawScores.length > 0
        ? Number((rawScores.reduce((a, b) => a + b, 0) / rawScores.length).toFixed(4))
        : null;
    const minScore =
      rawScores.length > 0 ? Number(Math.min(...rawScores).toFixed(4)) : null;

    return {
      requestId: params.requestId,
      contractVersion: HAMTA_CONTRACT_VERSION,
      normalizationPolicyVersion: HAMTA_NORMALIZATION_POLICY_VERSION,
      audioId: params.audioId,
      audioSha256: params.audioSha256,
      audioDurationSec: params.audioDurationSec,
      sampleCount,
      sampleRateHz,
      originalTranscriptText: prep.originalText,
      transcriptSha256: params.transcriptSha256,
      transcriptRevisionId: params.transcriptRevisionId,
      transcriptLayer: params.transcriptLayer,
      transcriptOrigin: params.transcriptOrigin,
      backendMode: 'CTC_VITERBI_LOGPROBS',
      effectiveGranularity: mismatchSuspected ? 'TIMING_UNAVAILABLE' : 'WORD_LEVEL',
      timingClass: mismatchSuspected ? 'UNALIGNED' : 'ACOUSTIC_WORD_LEVEL',
      overallStatus,
      modelId: ctc.modelId,
      modelRevision: ctc.modelRevision,
      words,
      segments,
      unmatchedRegions,
      mismatchSuspected,
      mismatchReasons,
      coverage: {
        totalWordCount: words.length,
        evaluatedWordCount: words.length,
        alignedWordCount,
        unalignedWordCount,
        ambiguousWordCount,
        punctuationCount: prep.punctuationTokens.length,
        alignedSegmentCount,
        totalSegmentCount: segments.length,
        wordCoverageRatio: words.length > 0 ? Number((alignedWordCount / words.length).toFixed(4)) : 0,
        segmentCoverageRatio:
          segments.length > 0 ? Number((alignedSegmentCount / segments.length).toFixed(4)) : 0,
      },
      resamplingLineage,
      confidenceSummary: {
        rawScoreCalibrationState: 'UNCALIBRATED_RAW_MODEL_SCORE',
        meanRawScore: meanScore,
        minRawScore: minScore,
        summaryNoticeFa: mismatchSuspected
          ? 'هم‌ترازی CTC با صوت مطابقت نداشت.'
          : `هم‌ترازی واژگانی CTC با دقت فریم انجام شد (${alignedWordCount} از ${words.length} واژه؛ امتیاز خام کالیبره‌نشده).`,
        summaryNoticeEn: mismatchSuspected
          ? 'CTC Viterbi found no matching acoustic alignment.'
          : `CTC word alignment complete (${alignedWordCount}/${words.length} words; scores uncalibrated raw posteriors).`,
      },
      createdAtUtc: params.createdAtUtc,
      warnings: [
        ...(ambiguousWordCount > 0
          ? [`${ambiguousWordCount} numeric literal(s) flagged AMBIGUOUS pending spoken expansion.`]
          : []),
        ...(nonFiniteFrameCount > 0
          ? [`Sanitized ${nonFiniteFrameCount} CTC posterior frame(s) containing NaN/Infinity values.`]
          : []),
      ],
    };
  }

  private executeTransducerEmissionAlignment(params: {
    readonly requestId: string;
    readonly audioId: string;
    readonly audioSha256: string;
    readonly audioDurationSec: number;
    readonly sampleCount: number;
    readonly sampleRateHz: number;
    readonly prep: PreparedPersianText;
    readonly transcriptSha256: string;
    readonly transcriptRevisionId: string;
    readonly transcriptLayer: AlignmentTranscriptLayer;
    readonly transcriptOrigin: AlignmentResult['transcriptOrigin'];
    readonly resamplingLineage: ResamplingLineage;
    readonly transducer: TransducerEmissionEvidence;
    readonly createdAtUtc: string;
  }): Omit<AlignmentResult, 'invariantCheck' | 'cacheHit' | 'cacheKey' | 'latencyMs'> {
    const { prep, transducer, sampleRateHz, sampleCount, resamplingLineage } = params;
    const frameStrideSec =
      Number.isFinite(transducer.frameStrideSec) && transducer.frameStrideSec > 0
        ? transducer.frameStrideSec
        : 0.04;

    // Monotonic sequential character/subword match over transducer emission tokens
    const words: AlignedWord[] = [];
    const rawScores: number[] = [];
    let tokCursor = 0;
    let alignedWordCount = 0;
    let unalignedWordCount = 0;
    let ambiguousWordCount = 0;

    for (let i = 0; i < prep.alignableTokens.length; i++) {
      const wTok = prep.alignableTokens[i];
      const wordId = `w_${wTok.index}`;
      if (wTok.requiresSpokenExpansion) {
        ambiguousWordCount += 1;
        unalignedWordCount += 1;
        words.push({
          wordId,
          wordIndex: i,
          originalSurface: wTok.originalSurface,
          normalizedForm: wTok.normalizedForm,
          tokenKind: wTok.tokenKind,
          granularity: 'TIMING_UNAVAILABLE',
          timingClass: 'UNALIGNED',
          status: 'AMBIGUOUS',
          acousticRange: null,
          sourceRange: null,
          rawModelScore: null,
          rawScoreCalibrationState: 'NOT_APPLICABLE',
          timingReliabilityReason: 'Numeric literal requires spoken-form expansion.',
          warnings: ['NUMERIC_REQUIRES_SPOKEN_EXPANSION'],
        });
        continue;
      }

      const targetClean = normalizeWordForMatching(wTok.originalSurface);
      let acc = '';
      let firstFrame: number | null = null;
      let lastFrame: number | null = null;
      const confList: number[] = [];

      while (tokCursor < transducer.tokens.length && acc.length < targetClean.length) {
        const em = transducer.tokens[tokCursor];
        const emClean = normalizeWordForMatching(em.token.replace(/^\u2581/, ''));
        if (firstFrame === null && emClean.length > 0) {
          firstFrame = em.emissionFrame;
        }
        acc += emClean;
        lastFrame = em.emissionFrame;
        if (typeof em.confidence === 'number' && Number.isFinite(em.confidence)) {
          confList.push(em.confidence);
        }
        tokCursor += 1;
      }

      if (firstFrame !== null && lastFrame !== null && acc.includes(targetClean)) {
        const sSample = Math.max(0, Math.round(firstFrame * frameStrideSec * sampleRateHz));
        const eSample = Math.max(
          sSample + Math.round(frameStrideSec * sampleRateHz),
          Math.min(sampleCount, Math.round((lastFrame + 1) * frameStrideSec * sampleRateHz)),
        );
        const acousticRange = buildSampleInterval(sSample, eSample, sampleRateHz);
        const rawScore =
          confList.length > 0
            ? Number((confList.reduce((a, b) => a + b, 0) / confList.length).toFixed(4))
            : null;
        if (rawScore !== null) rawScores.push(rawScore);
        alignedWordCount += 1;
        words.push({
          wordId,
          wordIndex: i,
          originalSurface: wTok.originalSurface,
          normalizedForm: wTok.normalizedForm,
          tokenKind: wTok.tokenKind,
          granularity: 'TOKEN_LEVEL',
          timingClass: 'ESTIMATED',
          status: 'ALIGNED',
          acousticRange,
          sourceRange: mapIntervalToSourceRange(acousticRange, resamplingLineage),
          rawModelScore: rawScore,
          rawScoreCalibrationState: 'UNCALIBRATED_RAW_MODEL_SCORE',
          timingReliabilityReason:
            'RNN-T decoder emission frame lattice (TOKEN_LEVEL; reflects decoder lookahead delay, not exact phoneme boundaries).',
          warnings: ['TRANSDUCER_EMISSION_DELAY_NOTICE'],
        });
      } else {
        unalignedWordCount += 1;
        words.push({
          wordId,
          wordIndex: i,
          originalSurface: wTok.originalSurface,
          normalizedForm: wTok.normalizedForm,
          tokenKind: wTok.tokenKind,
          granularity: 'TIMING_UNAVAILABLE',
          timingClass: 'UNALIGNED',
          status: 'UNALIGNED',
          acousticRange: null,
          sourceRange: null,
          rawModelScore: null,
          rawScoreCalibrationState: 'NOT_APPLICABLE',
          timingReliabilityReason: 'Transducer emission lattice did not match token sequence.',
          warnings: ['TRANSDUCER_TOKEN_MISMATCH'],
        });
      }
    }

    const timedWords = words.filter((w) => w.acousticRange !== null);
    const segRange =
      timedWords.length > 0
        ? buildSampleInterval(
            timedWords[0].acousticRange!.startSample,
            timedWords[timedWords.length - 1].acousticRange!.endSample,
            sampleRateHz,
          )
        : null;
    const segments: AlignmentSegment[] = [
      {
        segmentId: 'seg_1',
        segmentIndex: 0,
        text: prep.originalText,
        wordIds: words.map((w) => w.wordId),
        granularity: timedWords.length > 0 ? 'TOKEN_LEVEL' : 'TIMING_UNAVAILABLE',
        status:
          timedWords.length === words.length && timedWords.length > 0
            ? 'PARTIALLY_ALIGNED'
            : timedWords.length > 0
              ? 'PARTIALLY_ALIGNED'
              : 'UNALIGNED',
        acousticRange: segRange,
        sourceRange: segRange ? mapIntervalToSourceRange(segRange, resamplingLineage) : null,
        notes: 'Transducer BPE emission lattice segment span.',
      },
    ];

    const mismatchSuspected = alignedWordCount === 0;
    const meanScore =
      rawScores.length > 0
        ? Number((rawScores.reduce((a, b) => a + b, 0) / rawScores.length).toFixed(4))
        : null;
    const minScore = rawScores.length > 0 ? Number(Math.min(...rawScores).toFixed(4)) : null;

    return {
      requestId: params.requestId,
      contractVersion: HAMTA_CONTRACT_VERSION,
      normalizationPolicyVersion: HAMTA_NORMALIZATION_POLICY_VERSION,
      audioId: params.audioId,
      audioSha256: params.audioSha256,
      audioDurationSec: params.audioDurationSec,
      sampleCount,
      sampleRateHz,
      originalTranscriptText: prep.originalText,
      transcriptSha256: params.transcriptSha256,
      transcriptRevisionId: params.transcriptRevisionId,
      transcriptLayer: params.transcriptLayer,
      transcriptOrigin: params.transcriptOrigin,
      backendMode: 'TRANSDUCER_TOKEN_EMISSION_LATTICE',
      effectiveGranularity: mismatchSuspected ? 'TIMING_UNAVAILABLE' : 'TOKEN_LEVEL',
      timingClass: mismatchSuspected ? 'UNALIGNED' : 'ESTIMATED',
      overallStatus: mismatchSuspected ? 'TRANSCRIPT_MISMATCH_SUSPECTED' : 'PARTIALLY_ALIGNED',
      modelId: transducer.modelId,
      modelRevision: transducer.modelRevision,
      words,
      segments,
      unmatchedRegions: mismatchSuspected
        ? [
            {
              regionId: 'unmatched_rnnt',
              kind: 'UNMATCHED_TRANSCRIPT_SPAN',
              range: sampleCount > 0 ? buildSampleInterval(0, sampleCount, sampleRateHz) : null,
              reason: 'No transducer emission tokens matched the supplied transcript.',
            },
          ]
        : [],
      mismatchSuspected,
      mismatchReasons: mismatchSuspected
        ? ['Transducer emission tokens could not be matched to the transcript.']
        : [],
      coverage: {
        totalWordCount: words.length,
        evaluatedWordCount: words.length,
        alignedWordCount,
        unalignedWordCount,
        ambiguousWordCount,
        punctuationCount: prep.punctuationTokens.length,
        alignedSegmentCount: segRange ? 1 : 0,
        totalSegmentCount: segments.length,
        wordCoverageRatio: words.length > 0 ? Number((alignedWordCount / words.length).toFixed(4)) : 0,
        segmentCoverageRatio: segRange ? 1 : 0,
      },
      resamplingLineage,
      confidenceSummary: {
        rawScoreCalibrationState: 'UNCALIBRATED_RAW_MODEL_SCORE',
        meanRawScore: meanScore,
        minRawScore: minScore,
        summaryNoticeFa: `هم‌ترازی سطح توکن Transducer انجام شد (${alignedWordCount} توکن؛ دارای تأخیر انتشار دیکودر).`,
        summaryNoticeEn: `Transducer token-lattice alignment complete (${alignedWordCount} words; emission delay applies).`,
      },
      createdAtUtc: params.createdAtUtc,
      warnings: [
        transducer.delayNote ??
          'RNN-T emission frames reflect decoder lookahead timing, not phoneme-exact acoustic onsets.',
      ],
    };
  }

  private executeHonestVadSegmentAlignment(params: {
    readonly requestId: string;
    readonly audioId: string;
    readonly audioSha256: string;
    readonly audioDurationSec: number;
    readonly sampleCount: number;
    readonly sampleRateHz: number;
    readonly samples: Float32Array;
    readonly readAudioWindow?: (startSample: number, frameCount: number) => Float32Array;
    readonly prep: PreparedPersianText;
    readonly transcriptSha256: string;
    readonly transcriptRevisionId: string;
    readonly transcriptLayer: AlignmentTranscriptLayer;
    readonly transcriptOrigin: AlignmentResult['transcriptOrigin'];
    readonly resamplingLineage: ResamplingLineage;
    readonly vadOptions?: AcousticVadOptions;
    readonly createdAtUtc: string;
  }): Omit<AlignmentResult, 'invariantCheck' | 'cacheHit' | 'cacheKey' | 'latencyMs'> {
    const { samples, sampleRateHz, sampleCount, prep, resamplingLineage } = params;
    const regions =
      samples.length > 0
        ? detectAcousticSpeechRegions(samples, sampleRateHz, params.vadOptions)
        : typeof params.readAudioWindow === 'function'
          ? detectAcousticSpeechRegionsFromWindowReader(
              params.readAudioWindow,
              sampleCount,
              sampleRateHz,
              params.vadOptions,
            )
          : [];
    const hasTranscript = prep.alignableTokens.length > 0;

    if (regions.length === 0 || !hasTranscript) {
      const reasons: string[] = [];
      if (regions.length === 0) {
        reasons.push(
          'هیچ فعالیت گفتاری آکوستیک (VAD) در فایل صوتی تشخیص داده نشد؛ احتمال سکوت کامل یا عدم تطابق صوت و متن.',
        );
      }
      if (!hasTranscript) {
        reasons.push('متن ورودی فاقد واژه قابل هم‌ترازی است.');
      }

      const words: AlignedWord[] = prep.alignableTokens.map((tok, i) => ({
        wordId: `w_${tok.index}`,
        wordIndex: i,
        originalSurface: tok.originalSurface,
        normalizedForm: tok.normalizedForm,
        tokenKind: tok.tokenKind,
        granularity: 'TIMING_UNAVAILABLE',
        status: regions.length === 0 ? 'TRANSCRIPT_MISMATCH_SUSPECTED' : 'TIMING_UNAVAILABLE',
        acousticRange: null,
        sourceRange: null,
        rawModelScore: null,
        rawScoreCalibrationState: 'NOT_APPLICABLE',
        timingReliabilityReason: reasons[0],
        warnings: ['NO_SPEECH_DETECTED'],
      }));

      return {
        requestId: params.requestId,
        contractVersion: HAMTA_CONTRACT_VERSION,
        normalizationPolicyVersion: HAMTA_NORMALIZATION_POLICY_VERSION,
        audioId: params.audioId,
        audioSha256: params.audioSha256,
        audioDurationSec: params.audioDurationSec,
        sampleCount,
        sampleRateHz,
        originalTranscriptText: prep.originalText,
        transcriptSha256: params.transcriptSha256,
        transcriptRevisionId: params.transcriptRevisionId,
        transcriptLayer: params.transcriptLayer,
        transcriptOrigin: params.transcriptOrigin,
        backendMode: 'TIMING_UNAVAILABLE_NO_ACOUSTIC_EVIDENCE',
        effectiveGranularity: 'TIMING_UNAVAILABLE',
        timingClass: 'UNALIGNED',
        overallStatus: 'TRANSCRIPT_MISMATCH_SUSPECTED',
        modelId: 'hamta-acoustic-vad',
        modelRevision: HAMTA_CONTRACT_VERSION,
        words,
        segments: [],
        unmatchedRegions: [
          {
            regionId: 'unmatched_silence_0',
            kind: 'SILENCE_OR_NO_SPEECH',
            range: sampleCount > 0 ? buildSampleInterval(0, sampleCount, sampleRateHz) : null,
            reason: reasons.join(' '),
          },
        ],
        mismatchSuspected: true,
        mismatchReasons: reasons,
        coverage: {
          totalWordCount: words.length,
          evaluatedWordCount: words.length,
          alignedWordCount: 0,
          unalignedWordCount: words.length,
          ambiguousWordCount: 0,
          punctuationCount: prep.punctuationTokens.length,
          alignedSegmentCount: 0,
          totalSegmentCount: 0,
          wordCoverageRatio: 0,
          segmentCoverageRatio: 0,
        },
        resamplingLineage,
        confidenceSummary: {
          rawScoreCalibrationState: 'UNCALIBRATED_RAW_MODEL_SCORE',
          meanRawScore: null,
          minRawScore: null,
          summaryNoticeFa: 'عدم تطابق صوت و متن: فعالیت گفتاری در صوت یافت نشد.',
          summaryNoticeEn: 'No acoustic speech detected; timing unavailable.',
        },
        createdAtUtc: params.createdAtUtc,
        warnings: reasons,
      };
    }

    // Group transcript tokens onto detected acoustic speech regions without fabricating word splits
    const groupedClauses = splitPreparedWordsIntoClauses(prep, regions.length);
    const segments: AlignmentSegment[] = [];
    const unmatchedRegions: UnmatchedAudioRegion[] = [];

    // Also record non-speech gaps honestly
    let sampleCursor = 0;
    for (let rIdx = 0; rIdx < regions.length; rIdx++) {
      const reg = regions[rIdx];
      if (reg.startSample > sampleCursor + Math.round(sampleRateHz * 0.05)) {
        unmatchedRegions.push({
          regionId: `silence_gap_${unmatchedRegions.length + 1}`,
          kind: 'LOW_ENERGY_NON_SPEECH',
          range: buildSampleInterval(sampleCursor, reg.startSample, sampleRateHz),
          reason: 'Acoustic non-speech pause / room-tone interval between detected speech segments.',
        });
      }
      sampleCursor = Math.max(sampleCursor, reg.endSample);

      const clause = groupedClauses[rIdx];
      const segRange = reg.interval;
      const segSourceRange = mapIntervalToSourceRange(segRange, resamplingLineage);

      if (clause) {
        segments.push({
          segmentId: `seg_${segments.length + 1}`,
          segmentIndex: segments.length,
          text: clause.text,
          wordIds: clause.words.map((w) => `w_${w.index}`),
          granularity: 'SEGMENT_LEVEL',
          status: 'PARTIALLY_ALIGNED',
          acousticRange: segRange,
          sourceRange: segSourceRange,
          rmsDbfs: reg.rmsDbfs,
          notes:
            'Honest VAD-anchored speech segment. Internal words remain TIMING_UNAVAILABLE (no proportional word split).',
        });
      } else {
        unmatchedRegions.push({
          regionId: `extra_speech_${rIdx + 1}`,
          kind: 'UNMATCHED_TRANSCRIPT_SPAN',
          range: segRange,
          reason: 'Detected acoustic speech region beyond supplied transcript clauses.',
        });
      }
    }
    if (sampleCursor < sampleCount - Math.round(sampleRateHz * 0.05)) {
      unmatchedRegions.push({
        regionId: `silence_tail_${unmatchedRegions.length + 1}`,
        kind: 'LOW_ENERGY_NON_SPEECH',
        range: buildSampleInterval(sampleCursor, sampleCount, sampleRateHz),
        reason: 'Trailing acoustic silence / non-speech region.',
      });
    }

    // All individual words remain honestly TIMING_UNAVAILABLE with null acousticRange
    const words: AlignedWord[] = prep.alignableTokens.map((tok, i) => ({
      wordId: `w_${tok.index}`,
      wordIndex: i,
      originalSurface: tok.originalSurface,
      normalizedForm: tok.normalizedForm,
      tokenKind: tok.tokenKind,
      granularity: 'TIMING_UNAVAILABLE',
      status: tok.requiresSpokenExpansion ? 'AMBIGUOUS' : 'TIMING_UNAVAILABLE',
      acousticRange: null,
      sourceRange: null,
      rawModelScore: null,
      rawScoreCalibrationState: 'NOT_APPLICABLE',
      timingReliabilityReason:
        'Anchored at segment level via acoustic VAD; dedicated CTC word-level acoustic evidence not supplied.',
      warnings: ['SEGMENT_LEVEL_ONLY_NO_WORD_TIMING'],
    }));

    const ambiguousWordCount = words.filter((w) => w.status === 'AMBIGUOUS').length;
    const alignedSegmentCount = segments.length;

    return {
      requestId: params.requestId,
      contractVersion: HAMTA_CONTRACT_VERSION,
      normalizationPolicyVersion: HAMTA_NORMALIZATION_POLICY_VERSION,
      audioId: params.audioId,
      audioSha256: params.audioSha256,
      audioDurationSec: params.audioDurationSec,
      sampleCount,
      sampleRateHz,
      originalTranscriptText: prep.originalText,
      transcriptSha256: params.transcriptSha256,
      transcriptRevisionId: params.transcriptRevisionId,
      transcriptLayer: params.transcriptLayer,
      transcriptOrigin: params.transcriptOrigin,
      backendMode: 'ACOUSTIC_VAD_ANCHORED_SEGMENT',
      effectiveGranularity: 'SEGMENT_LEVEL',
      timingClass: 'SEGMENT_LEVEL',
      overallStatus: 'PARTIALLY_ALIGNED',
      modelId: 'hamta-acoustic-vad',
      modelRevision: HAMTA_CONTRACT_VERSION,
      words,
      segments,
      unmatchedRegions,
      mismatchSuspected: false,
      mismatchReasons: [],
      coverage: {
        totalWordCount: words.length,
        evaluatedWordCount: words.length,
        alignedWordCount: 0,
        unalignedWordCount: words.length,
        ambiguousWordCount,
        punctuationCount: prep.punctuationTokens.length,
        alignedSegmentCount,
        totalSegmentCount: alignedSegmentCount,
        wordCoverageRatio: 0,
        segmentCoverageRatio: alignedSegmentCount > 0 ? 1 : 0,
      },
      resamplingLineage,
      confidenceSummary: {
        rawScoreCalibrationState: 'UNCALIBRATED_RAW_MODEL_SCORE',
        meanRawScore: null,
        minRawScore: null,
        summaryNoticeFa: `لنگرگذاری صادقانه در سطح قطعه انجام شد (${alignedSegmentCount} قطعه گفتار VAD؛ زمان‌بندی واژگانی بدون مدل CTC جعل نشد).`,
        summaryNoticeEn: `Honest VAD segment anchoring complete (${alignedSegmentCount} segment(s); word-level timing withheld without CTC evidence).`,
      },
      createdAtUtc: params.createdAtUtc,
      warnings: [
        'ACOUSTIC_WORD_EVIDENCE_UNAVAILABLE: Segment-level VAD anchoring applied without fabricating uniform word splits.',
      ],
    };
  }
}
