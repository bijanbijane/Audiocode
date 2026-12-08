/**
 * HAMTA — Persian Alignment Benchmark Suite
 *
 * Production-grade benchmarking, dataset versioning, WAV sample ingestion,
 * speaker/session-disjoint train/validation/test split governance,
 * human annotation lifecycle (DRAFT -> IN_REVIEW -> APPROVED_GOLD / REJECTED)
 * with immutable Gold versioning and strict anti-leakage guardrails,
 * strategy runner (CTC / Transducer / VAD), 10-category linguistic/acoustic
 * error analysis, regression baseline comparison, and JSON/CSV/Markdown reporting.
 *
 * Honesty & Non-Leakage Rules:
 *   - Synthetic fixtures and HAMTA self-outputs are NEVER allowed into `APPROVED_GOLD`.
 *   - Datasets with 0 approved human gold samples explicitly report `NOT_MEASURED_NO_GOLD_CORPUS_ON_DISK`.
 *   - Unaligned / segment-only strategies never produce fabricated word-level MAE scores.
 */

import { sha256Bytes } from '../utils/StreamingSha256';
import {
  type AlignmentBackendMode,
  type AlignmentEvaluationMetrics,
  type AlignmentGranularity,
  type AlignmentReferenceWord,
  type AlignmentRequestInput,
  type AlignmentTimingClass,
  type AlignmentWordStatus,
  type CtcLogProbEvidence,
  detectAcousticSpeechRegions,
  HAMTA_CONTRACT_VERSION,
  HamtaAlignmentEngine,
  type PersianAlignmentEvalCategory,
  type TransducerEmissionEvidence,
} from './HamtaAlignmentEngine';
import { decodeAudioBufferToMonoPcm } from './HamtaCtcEvidenceProvider';
import {
  type AlignmentFailureCategory,
  auditHumanAnnotationAgainstTranscript,
  BENCHMARK_TOLERANCES_MS,
  type BoundaryDistributionBucket,
  type ComprehensiveAlignmentEvalReport,
  evaluateHamtaComprehensive,
  extractWordsFromTextGrid,
  type GoldAnnotationValidationReport,
  type GoldCorpusHonestStatus,
  type HumanAnnotationAuditReport,
  inspectGoldCorpusStatus,
  parsePraatTextGrid,
  validateGoldWordAnnotations,
} from './HamtaEvaluationHarness';

export type BenchmarkAnnotationReviewState =
  | 'DRAFT'
  | 'IN_REVIEW'
  | 'APPROVED_GOLD'
  | 'REJECTED';

export type BenchmarkAnnotationSource =
  | 'HUMAN_ANNOTATOR'
  | 'EXTERNAL_TEXTGRID'
  | 'SYNTHETIC_FIXTURE'
  | 'HAMTA_MODEL_OUTPUT';

export type BenchmarkStrategyId =
  | 'CTC_VITERBI'
  | 'TRANSDUCER_LATTICE'
  | 'VAD_SEGMENT_ANCHORED';

export type DatasetSplitRole = 'UNASSIGNED' | 'TRAIN' | 'VALIDATION' | 'TEST';

export type BenchmarkTranscriptSource =
  | 'HUMAN_TRANSCRIPTION'
  | 'SHAHAB_ASR'
  | 'INDEPENDENT_SCRIPT'
  | 'USER_CORRECTED';

export type BenchmarkSpeechStyle =
  | 'CLEAN_READ'
  | 'CONVERSATIONAL'
  | 'COLLOQUIAL'
  | 'FAST'
  | 'SLOW'
  | 'CONTINUOUS'
  | 'NOISY'
  | 'MIXED_CODE_SWITCH';

export interface DatasetLicenseMetadata {
  readonly licenseName: string;
  readonly rightsVerified: boolean;
  readonly attribution?: string;
  readonly evaluationAllowed: boolean;
  readonly modificationAllowed: boolean;
}

export interface BenchmarkAudioSample {
  readonly sampleId: string;
  readonly title: string;
  readonly category: PersianAlignmentEvalCategory;
  readonly speechStyle: BenchmarkSpeechStyle;
  readonly language: 'fa' | 'fa-en';
  readonly speakerId: string;
  readonly sessionId: string;
  readonly speakerCount: number;
  readonly sampleRateHz: number;
  readonly channelsSource: number;
  readonly bitDepth: number;
  readonly formatLabel: string;
  readonly durationSec: number;
  readonly audioSha256: string;
  readonly samples: Float32Array;
  readonly transcriptText: string;
  readonly transcriptSource: BenchmarkTranscriptSource;
  readonly licenseInfo: DatasetLicenseMetadata;
  readonly split: DatasetSplitRole;
  readonly ctcEvidence?: CtcLogProbEvidence;
  readonly transducerEvidence?: TransducerEmissionEvidence;
  readonly modelProvenanceNote?: string;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
}

export interface BenchmarkWordAnnotation {
  readonly annotationId: string;
  readonly word: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly annotatorId: string;
  readonly updatedAtIso: string;
  readonly ambiguous?: boolean;
  readonly ambiguityNote?: string;
}

export interface BenchmarkGoldVersionRecord {
  readonly versionNumber: number;
  readonly words: readonly BenchmarkWordAnnotation[];
  readonly source: BenchmarkAnnotationSource;
  readonly annotatorId: string;
  readonly reviewerId: string;
  readonly reviewNotes?: string;
  readonly approvedAtIso: string;
  readonly annotationSha256: string;
}

export interface BenchmarkAnnotationChangeEvent {
  readonly eventId: string;
  readonly timestampIso: string;
  readonly actorId: string;
  readonly action:
    | 'CREATED'
    | 'EDITED'
    | 'IMPORTED_TEXTGRID'
    | 'BATCH_SHIFT'
    | 'SUBMITTED_FOR_REVIEW'
    | 'APPROVED_GOLD'
    | 'REJECTED'
    | 'FORKED_FROM_APPROVED_GOLD';
  readonly revisionNumber: number;
  readonly summary: string;
}

export interface BenchmarkSampleAnnotationRecord {
  readonly sampleId: string;
  readonly words: readonly BenchmarkWordAnnotation[];
  readonly source: BenchmarkAnnotationSource;
  readonly reviewState: BenchmarkAnnotationReviewState;
  readonly primaryAnnotatorId: string;
  readonly reviewerId?: string;
  readonly reviewNotes?: string;
  readonly approvedAtIso?: string;
  readonly revisionNumber: number;
  readonly activeGoldVersion: number | null;
  readonly goldHistory: readonly BenchmarkGoldVersionRecord[];
  readonly changeHistory: readonly BenchmarkAnnotationChangeEvent[];
  readonly validationReport: GoldAnnotationValidationReport;
  readonly auditReport: HumanAnnotationAuditReport;
}

export interface DatasetChangeLogEntry {
  readonly changeId: string;
  readonly timestampIso: string;
  readonly actorId: string;
  readonly action: string;
  readonly sampleId?: string;
  readonly detail: string;
}

export interface SplitLeakageConflict {
  readonly key: string;
  readonly splits: readonly DatasetSplitRole[];
  readonly sampleIds: readonly string[];
}

export interface SplitIntegrityReport {
  readonly passed: boolean;
  readonly speakerLeaks: readonly SplitLeakageConflict[];
  readonly sessionLeaks: readonly SplitLeakageConflict[];
  readonly audioHashLeaks: readonly SplitLeakageConflict[];
  readonly splitCounts: Readonly<Record<DatasetSplitRole, number>>;
}

export interface BenchmarkDatasetSnapshot {
  readonly datasetId: string;
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly createdAtIso: string;
  readonly snapshotSha256: string;
  readonly sampleIds: readonly string[];
  readonly approvedGoldCount: number;
  readonly draftOrReviewCount: number;
  readonly syntheticOrSelfCount: number;
  readonly splitIntegrity: SplitIntegrityReport;
  readonly goldCorpusStatus: GoldCorpusHonestStatus;
}

export type TimingProvenanceClass =
  | 'ACOUSTIC_WORD_LEVEL'
  | 'SEGMENT_ANCHORED_OR_ESTIMATED'
  | 'UNALIGNED';

export type StrategyExecutionAvailability =
  | 'RUNNABLE_BASELINE'
  | 'EXECUTED_WITH_EVIDENCE'
  | 'UNAVAILABLE_MISSING_WEIGHTS';

export interface BenchmarkSampleRunEntry {
  readonly sampleId: string;
  readonly title: string;
  readonly category: PersianAlignmentEvalCategory;
  readonly speechStyle: BenchmarkSpeechStyle;
  readonly split: DatasetSplitRole;
  readonly sampleRateHz: number;
  readonly strategyId: BenchmarkStrategyId;
  readonly reviewState: BenchmarkAnnotationReviewState | 'NO_ANNOTATION';
  readonly goldVerified: boolean;
  readonly goldVersionUsed: number | null;
  readonly reviewerId?: string;
  readonly approvedAtIso?: string;
  readonly backendMode: AlignmentBackendMode;
  readonly effectiveGranularity: AlignmentGranularity;
  readonly timingClass: AlignmentTimingClass;
  readonly timingProvenanceClass: TimingProvenanceClass;
  readonly timingProvenanceNotice: string;
  readonly alignmentStatus: AlignmentWordStatus;
  readonly modelId: string;
  readonly modelRevision: string;
  readonly modelConfigSummary: string;
  readonly latencyMs: number;
  readonly failureReason: string | null;
  readonly report: ComprehensiveAlignmentEvalReport;
  readonly error?: string;
}

export interface BenchmarkToleranceSummary {
  readonly toleranceMs: number;
  readonly meanPrecision: number;
  readonly meanRecall: number;
  readonly meanF1: number;
}

export type BenchmarkErrorCategoryKey =
  | 'SHORT_WORDS'
  | 'LONG_WORDS'
  | 'FAST_SPEECH'
  | 'SLOW_SPEECH'
  | 'INTERNAL_PAUSES'
  | 'CONTINUOUS_SPEECH'
  | 'COLLOQUIAL_SPEECH'
  | 'NUMERALS'
  | 'ZWNJ_COMPOUNDS'
  | 'OOV_OR_UNALIGNED';

export interface BenchmarkCategoryBreakdown {
  readonly category: BenchmarkErrorCategoryKey;
  readonly matchedWordCount: number;
  readonly meanBoundaryMaeMs: number | null;
  readonly maxBoundaryErrorMs: number | null;
  readonly meanWordIou: number | null;
}

export interface BenchmarkStrategyAggregateMetrics {
  readonly strategyId: BenchmarkStrategyId;
  readonly strategyAvailability: StrategyExecutionAvailability;
  readonly timingProvenanceClass: TimingProvenanceClass;
  readonly sampleCount: number;
  readonly goldSampleCount: number;
  readonly measuredWordErrorSampleCount: number;
  readonly meanOnsetMaeMs: number | null;
  readonly meanOffsetMaeMs: number | null;
  readonly meanBoundaryMaeMs: number | null;
  readonly medianBoundaryErrorMs: number | null;
  readonly p90BoundaryErrorMs: number | null;
  readonly p95BoundaryErrorMs: number | null;
  readonly maxBoundaryErrorMs: number | null;
  readonly stdDevBoundaryErrorMs: number | null;
  readonly meanDurationMaeMs: number | null;
  readonly meanWordIou: number | null;
  readonly meanCoverageRatio: number;
  readonly meanMissingWordRate: number;
  readonly totalOmittedWordCount: number;
  readonly totalInsertedWordCount: number;
  readonly totalMismatchedWordCount: number;
  readonly totalAmbiguousWordCount: number;
  readonly meanSegmentOnsetErrorMs: number | null;
  readonly meanSegmentOffsetErrorMs: number | null;
  readonly meanSegmentSpanCoverageRatio: number | null;
  readonly failureRate: number;
  readonly meanLatencyMs: number;
  readonly toleranceSummary: readonly BenchmarkToleranceSummary[];
  readonly boundaryDistribution: readonly BoundaryDistributionBucket[];
  readonly categoryBreakdown: readonly BenchmarkCategoryBreakdown[];
  readonly failureCounts: Readonly<Record<AlignmentFailureCategory, number>>;
}

export interface BenchmarkRunSummary {
  readonly runId: string;
  readonly engineVersion: string;
  readonly datasetId: string;
  readonly datasetVersion: string;
  readonly snapshotSha256: string;
  readonly splitFilter: DatasetSplitRole | 'ALL';
  readonly onlyApprovedGoldEnforced?: boolean;
  readonly excludedSamplesSummary?: {
    readonly draft: number;
    readonly inReview: number;
    readonly rejected: number;
    readonly noAnnotation: number;
    readonly syntheticFixture: number;
  };
  readonly hardwareRuntime: string;
  readonly processingDurationMs: number;
  readonly executedAtIso: string;
  readonly goldCorpusStatus: GoldCorpusHonestStatus;
  readonly strategies: readonly BenchmarkStrategyId[];
  readonly sampleRuns: readonly BenchmarkSampleRunEntry[];
  readonly strategySummaries: Readonly<
    Partial<Record<BenchmarkStrategyId, BenchmarkStrategyAggregateMetrics>>
  >;
  readonly cancelled: boolean;
}

export interface RegressionThresholds {
  readonly maxBoundaryMaeDeltaMs: number;
  readonly maxF1Drop50ms: number;
  readonly maxCoverageDrop: number;
  readonly maxMissingRateIncrease: number;
}

export interface RegressionComparisonReport {
  readonly baselineRunId: string;
  readonly currentRunId: string;
  readonly strategyId: BenchmarkStrategyId;
  readonly passed: boolean;
  readonly thresholds: RegressionThresholds;
  readonly deltas: {
    readonly boundaryMaeDeltaMs: number | null;
    readonly f1At50msDelta: number | null;
    readonly coverageDelta: number;
    readonly missingRateDelta: number;
  };
  readonly violations: readonly string[];
}

export interface SerializedBenchmarkSample {
  readonly sampleId: string;
  readonly title: string;
  readonly category: PersianAlignmentEvalCategory;
  readonly speechStyle: BenchmarkSpeechStyle;
  readonly language: 'fa' | 'fa-en';
  readonly speakerId: string;
  readonly sessionId: string;
  readonly speakerCount: number;
  readonly sampleRateHz: number;
  readonly channelsSource: number;
  readonly bitDepth: number;
  readonly formatLabel: string;
  readonly durationSec: number;
  readonly audioSha256: string;
  readonly samplesBase64: string;
  readonly transcriptText: string;
  readonly transcriptSource: BenchmarkTranscriptSource;
  readonly licenseInfo: DatasetLicenseMetadata;
  readonly split: DatasetSplitRole;
  readonly modelProvenanceNote?: string;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
}

export interface SerializedBenchmarkWorkspaceState {
  readonly schemaVersion: 2;
  readonly savedAtIso: string;
  readonly samples: readonly SerializedBenchmarkSample[];
  readonly annotations: readonly BenchmarkSampleAnnotationRecord[];
  readonly snapshots: readonly BenchmarkDatasetSnapshot[];
  readonly runs: readonly BenchmarkRunSummary[];
  readonly datasetChangeLog: readonly DatasetChangeLogEntry[];
}

export const DEFAULT_REGRESSION_THRESHOLDS: RegressionThresholds = {
  maxBoundaryMaeDeltaMs: 5,
  maxF1Drop50ms: 0.03,
  maxCoverageDrop: 0.03,
  maxMissingRateIncrease: 0.03,
};

function meanOrNull(values: readonly (number | null | undefined)[]): number | null {
  const finite = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (finite.length === 0) return null;
  return Number((finite.reduce((a, b) => a + b, 0) / finite.length).toFixed(4));
}

function maxOrNull(values: readonly (number | null | undefined)[]): number | null {
  const finite = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (finite.length === 0) return null;
  return Number(Math.max(...finite).toFixed(4));
}

function hashTextSha256(text: string): string {
  const encoded = new TextEncoder().encode(text);
  return sha256Bytes(encoded);
}

function hashFloat32Samples(samples: Float32Array): string {
  const byteView = new Uint8Array(
    samples.buffer,
    samples.byteOffset,
    samples.byteLength,
  );
  return sha256Bytes(byteView);
}

function float32ToBase64(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToFloat32(b64: string): Float32Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Float32Array(bytes.buffer);
}

function detectRuntimeLabel(): string {
  if (typeof window !== 'undefined' && typeof navigator !== 'undefined') {
    const cores = typeof navigator.hardwareConcurrency === 'number' ? ` · ${navigator.hardwareConcurrency} cores` : '';
    return `Browser WebAssembly / WebAudio${cores}`;
  }
  return `Node.js ${typeof process !== 'undefined' ? process.version : 'runtime'}`;
}

function emptyFailureCounts(): Record<AlignmentFailureCategory, number> {
  return {
    NONE: 0,
    SILENCE_NO_SPEECH: 0,
    TRANSCRIPT_MISMATCH: 0,
    SEGMENT_ONLY_NO_CTC: 0,
    NUMERIC_AMBIGUOUS: 0,
    OOV_OR_UNALIGNED_WORDS: 0,
    BOUNDARY_DRIFT_HIGH: 0,
    STRUCTURAL_INVARIANT_ERROR: 0,
  };
}

function defaultSpeechStyleForCategory(cat: PersianAlignmentEvalCategory): BenchmarkSpeechStyle {
  switch (cat) {
    case 'COLLOQUIAL_CONVERSATIONAL':
      return 'COLLOQUIAL';
    case 'FAST_SPEECH':
      return 'FAST';
    case 'SLOW_DELIBERATE':
      return 'SLOW';
    case 'NOISY_REVERBERANT':
      return 'NOISY';
    case 'MIXED_PERSIAN_ENGLISH':
      return 'MIXED_CODE_SWITCH';
    default:
      return 'CLEAN_READ';
  }
}

export class HamtaBenchmarkSuite {
  private readonly samples = new Map<string, BenchmarkAudioSample>();
  private readonly annotations = new Map<string, BenchmarkSampleAnnotationRecord>();
  private readonly snapshots = new Map<string, BenchmarkDatasetSnapshot>();
  private readonly runs: BenchmarkRunSummary[] = [];
  private readonly datasetChangeLog: DatasetChangeLogEntry[] = [];

  private appendDatasetLog(actorId: string, action: string, detail: string, sampleId?: string): void {
    this.datasetChangeLog.push({
      changeId: `chg_${Date.now()}_${this.datasetChangeLog.length + 1}`,
      timestampIso: new Date().toISOString(),
      actorId: actorId.trim() || 'system',
      action,
      sampleId,
      detail,
    });
  }

  public listDatasetChangeLog(): DatasetChangeLogEntry[] {
    return [...this.datasetChangeLog];
  }

  public registerAudioSampleFromWav(params: {
    readonly sampleId?: string;
    readonly title: string;
    readonly category: PersianAlignmentEvalCategory;
    readonly speechStyle?: BenchmarkSpeechStyle;
    readonly wavBytes: Uint8Array;
    readonly transcriptText: string;
    readonly transcriptSource?: BenchmarkTranscriptSource;
    readonly language?: 'fa' | 'fa-en';
    readonly speakerId?: string;
    readonly sessionId?: string;
    readonly speakerCount?: number;
    readonly split?: DatasetSplitRole;
    readonly licenseInfo?: Partial<DatasetLicenseMetadata>;
    readonly ctcEvidence?: CtcLogProbEvidence;
    readonly transducerEvidence?: TransducerEmissionEvidence;
    readonly actorId?: string;
  }): BenchmarkAudioSample {
    const decoded = decodeAudioBufferToMonoPcm(params.wavBytes);
    const sampleRateHz = decoded.sampleRateHz;
    const pcm = decoded.samples;
    const audioSha256 = sha256Bytes(params.wavBytes);
    const sampleId =
      params.sampleId?.trim() || `bench_wav_${audioSha256.slice(0, 12)}`;

    const nowIso = new Date().toISOString();
    const speakerId = params.speakerId?.trim() || `spk_${audioSha256.slice(0, 8)}`;
    const sessionId = params.sessionId?.trim() || `sess_${audioSha256.slice(0, 8)}`;
    const split: DatasetSplitRole = params.split ?? 'UNASSIGNED';

    if (split !== 'UNASSIGNED') {
      this.assertNoSplitLeakageForCandidate(sampleId, split, speakerId, sessionId, audioSha256);
    }

    const sample: BenchmarkAudioSample = {
      sampleId,
      title: params.title.trim() || sampleId,
      category: params.category,
      speechStyle: params.speechStyle ?? defaultSpeechStyleForCategory(params.category),
      language: params.language ?? 'fa',
      speakerId,
      sessionId,
      speakerCount: Math.max(1, params.speakerCount ?? 1),
      sampleRateHz,
      channelsSource: decoded.channelsSource,
      bitDepth: decoded.bitDepth,
      formatLabel: decoded.formatLabel,
      durationSec: Number((pcm.length / sampleRateHz).toFixed(4)),
      audioSha256,
      samples: pcm,
      transcriptText: params.transcriptText,
      transcriptSource: params.transcriptSource ?? 'HUMAN_TRANSCRIPTION',
      licenseInfo: {
        licenseName: params.licenseInfo?.licenseName?.trim() || 'UNSPECIFIED_INTERNAL_EVAL',
        rightsVerified: Boolean(params.licenseInfo?.rightsVerified ?? false),
        attribution: params.licenseInfo?.attribution?.trim() || undefined,
        evaluationAllowed: params.licenseInfo?.evaluationAllowed ?? true,
        modificationAllowed: params.licenseInfo?.modificationAllowed ?? false,
      },
      split,
      ctcEvidence: params.ctcEvidence,
      transducerEvidence: params.transducerEvidence,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };
    this.samples.set(sampleId, sample);
    this.appendDatasetLog(
      params.actorId ?? 'dataset_curator',
      'REGISTER_WAV_SAMPLE',
      `Registered WAV sample "${sample.title}" (${sample.sampleRateHz}Hz, ${sample.durationSec}s, split=${sample.split})`,
      sampleId,
    );
    return sample;
  }

  public registerPcmSample(params: {
    readonly sampleId?: string;
    readonly title: string;
    readonly category: PersianAlignmentEvalCategory;
    readonly speechStyle?: BenchmarkSpeechStyle;
    readonly samples: Float32Array;
    readonly sampleRateHz: number;
    readonly transcriptText: string;
    readonly transcriptSource?: BenchmarkTranscriptSource;
    readonly language?: 'fa' | 'fa-en';
    readonly speakerId?: string;
    readonly sessionId?: string;
    readonly speakerCount?: number;
    readonly split?: DatasetSplitRole;
    readonly licenseInfo?: Partial<DatasetLicenseMetadata>;
    readonly ctcEvidence?: CtcLogProbEvidence;
    readonly transducerEvidence?: TransducerEmissionEvidence;
    readonly actorId?: string;
  }): BenchmarkAudioSample {
    if (!Number.isFinite(params.sampleRateHz) || params.sampleRateHz <= 0) {
      throw new Error('HAMTA_BENCHMARK_INVALID_SAMPLE_RATE');
    }
    if (!params.samples || params.samples.length === 0) {
      throw new Error('HAMTA_BENCHMARK_EMPTY_PCM_SAMPLES');
    }
    for (let i = 0; i < params.samples.length; i++) {
      if (!Number.isFinite(params.samples[i])) {
        throw new Error(`HAMTA_BENCHMARK_NON_FINITE_PCM_AT_${i}`);
      }
    }
    const audioSha256 = hashFloat32Samples(params.samples);
    const sampleId =
      params.sampleId?.trim() || `bench_pcm_${audioSha256.slice(0, 12)}`;
    const nowIso = new Date().toISOString();
    const speakerId = params.speakerId?.trim() || `spk_${audioSha256.slice(0, 8)}`;
    const sessionId = params.sessionId?.trim() || `sess_${audioSha256.slice(0, 8)}`;
    const split: DatasetSplitRole = params.split ?? 'UNASSIGNED';

    if (split !== 'UNASSIGNED') {
      this.assertNoSplitLeakageForCandidate(sampleId, split, speakerId, sessionId, audioSha256);
    }

    const sample: BenchmarkAudioSample = {
      sampleId,
      title: params.title.trim() || sampleId,
      category: params.category,
      speechStyle: params.speechStyle ?? defaultSpeechStyleForCategory(params.category),
      language: params.language ?? 'fa',
      speakerId,
      sessionId,
      speakerCount: Math.max(1, params.speakerCount ?? 1),
      sampleRateHz: params.sampleRateHz,
      channelsSource: 1,
      bitDepth: 32,
      formatLabel: 'PCM_F32',
      durationSec: Number((params.samples.length / params.sampleRateHz).toFixed(4)),
      audioSha256,
      samples: params.samples,
      transcriptText: params.transcriptText,
      transcriptSource: params.transcriptSource ?? 'HUMAN_TRANSCRIPTION',
      licenseInfo: {
        licenseName: params.licenseInfo?.licenseName?.trim() || 'SYNTHETIC_INTERNAL_CALIBRATION',
        rightsVerified: Boolean(params.licenseInfo?.rightsVerified ?? false),
        attribution: params.licenseInfo?.attribution?.trim() || undefined,
        evaluationAllowed: params.licenseInfo?.evaluationAllowed ?? true,
        modificationAllowed: params.licenseInfo?.modificationAllowed ?? false,
      },
      split,
      ctcEvidence: params.ctcEvidence,
      transducerEvidence: params.transducerEvidence,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };
    this.samples.set(sampleId, sample);
    this.appendDatasetLog(
      params.actorId ?? 'dataset_curator',
      'REGISTER_PCM_SAMPLE',
      `Registered PCM sample "${sample.title}" (${sample.sampleRateHz}Hz, split=${sample.split})`,
      sampleId,
    );
    return sample;
  }

  public updateSampleMetadata(
    sampleId: string,
    updates: {
      readonly title?: string;
      readonly category?: PersianAlignmentEvalCategory;
      readonly speechStyle?: BenchmarkSpeechStyle;
      readonly language?: 'fa' | 'fa-en';
      readonly speakerId?: string;
      readonly sessionId?: string;
      readonly transcriptText?: string;
      readonly transcriptSource?: BenchmarkTranscriptSource;
      readonly licenseInfo?: Partial<DatasetLicenseMetadata>;
      readonly ctcEvidence?: CtcLogProbEvidence;
      readonly transducerEvidence?: TransducerEmissionEvidence;
      readonly modelProvenanceNote?: string;
    },
    actorId = 'dataset_curator',
  ): BenchmarkAudioSample {
    const existing = this.samples.get(sampleId);
    if (!existing) {
      throw new Error(`HAMTA_BENCHMARK_SAMPLE_NOT_FOUND:${sampleId}`);
    }
    const nextSpeakerId = updates.speakerId !== undefined ? updates.speakerId.trim() || existing.speakerId : existing.speakerId;
    const nextSessionId = updates.sessionId !== undefined ? updates.sessionId.trim() || existing.sessionId : existing.sessionId;
    if (existing.split !== 'UNASSIGNED') {
      this.assertNoSplitLeakageForCandidate(
        sampleId,
        existing.split,
        nextSpeakerId,
        nextSessionId,
        existing.audioSha256,
      );
    }

    const updated: BenchmarkAudioSample = {
      ...existing,
      title: updates.title !== undefined ? updates.title.trim() || existing.title : existing.title,
      category: updates.category ?? existing.category,
      speechStyle: updates.speechStyle ?? existing.speechStyle,
      language: updates.language ?? existing.language,
      speakerId: nextSpeakerId,
      sessionId: nextSessionId,
      transcriptText: updates.transcriptText !== undefined ? updates.transcriptText : existing.transcriptText,
      transcriptSource: updates.transcriptSource ?? existing.transcriptSource,
      licenseInfo: updates.licenseInfo
        ? {
            licenseName: updates.licenseInfo.licenseName?.trim() || existing.licenseInfo.licenseName,
            rightsVerified: updates.licenseInfo.rightsVerified ?? existing.licenseInfo.rightsVerified,
            attribution:
              updates.licenseInfo.attribution !== undefined
                ? updates.licenseInfo.attribution.trim() || undefined
                : existing.licenseInfo.attribution,
            evaluationAllowed:
              updates.licenseInfo.evaluationAllowed ?? existing.licenseInfo.evaluationAllowed,
            modificationAllowed:
              updates.licenseInfo.modificationAllowed ?? existing.licenseInfo.modificationAllowed,
          }
        : existing.licenseInfo,
      ctcEvidence: updates.ctcEvidence !== undefined ? updates.ctcEvidence : existing.ctcEvidence,
      transducerEvidence:
        updates.transducerEvidence !== undefined
          ? updates.transducerEvidence
          : existing.transducerEvidence,
      modelProvenanceNote: updates.modelProvenanceNote ?? existing.modelProvenanceNote,
      updatedAtIso: new Date().toISOString(),
    };
    this.samples.set(sampleId, updated);

    // Recompute transcript audit if an annotation exists
    const ann = this.annotations.get(sampleId);
    if (ann && updates.transcriptText !== undefined) {
      const speechRegions = detectAcousticSpeechRegions(updated.samples, updated.sampleRateHz);
      const nextAudit = auditHumanAnnotationAgainstTranscript({
        words: ann.words,
        transcriptText: updated.transcriptText,
        audioDurationSec: updated.durationSec,
        speechRegions,
      });
      this.annotations.set(sampleId, {
        ...ann,
        auditReport: nextAudit,
      });
    }

    this.appendDatasetLog(actorId, 'UPDATE_SAMPLE_METADATA', `Updated metadata for ${sampleId}`, sampleId);
    return updated;
  }

  public attachCtcEvidenceToSample(
    sampleId: string,
    ctcEvidence: CtcLogProbEvidence,
    note?: string,
    actorId = 'ctc_loader',
  ): BenchmarkAudioSample {
    return this.updateSampleMetadata(
      sampleId,
      {
        ctcEvidence,
        modelProvenanceNote:
          note ?? `Attached CTC evidence (${ctcEvidence.modelId}@${ctcEvidence.modelRevision})`,
      },
      actorId,
    );
  }

  private assertNoSplitLeakageForCandidate(
    sampleId: string,
    targetSplit: DatasetSplitRole,
    speakerId: string,
    sessionId: string,
    audioSha256: string,
  ): void {
    if (targetSplit === 'UNASSIGNED') return;
    for (const other of this.samples.values()) {
      if (other.sampleId === sampleId || other.split === 'UNASSIGNED') continue;
      if (other.split !== targetSplit) {
        if (other.speakerId === speakerId) {
          throw new Error(
            `HAMTA_BENCHMARK_SPLIT_LEAKAGE_DETECTED: Speaker "${speakerId}" already belongs to ${other.split} (${other.sampleId}). Cannot assign to ${targetSplit}.`,
          );
        }
        if (other.sessionId === sessionId) {
          throw new Error(
            `HAMTA_BENCHMARK_SPLIT_LEAKAGE_DETECTED: Session "${sessionId}" already belongs to ${other.split} (${other.sampleId}). Cannot assign to ${targetSplit}.`,
          );
        }
        if (other.audioSha256 === audioSha256) {
          throw new Error(
            `HAMTA_BENCHMARK_SPLIT_LEAKAGE_DETECTED: Identical audio SHA-256 already exists in ${other.split} (${other.sampleId}).`,
          );
        }
      }
    }
  }

  public assignSampleSplit(
    sampleId: string,
    split: DatasetSplitRole,
    actorId = 'dataset_curator',
  ): BenchmarkAudioSample {
    const existing = this.samples.get(sampleId);
    if (!existing) {
      throw new Error(`HAMTA_BENCHMARK_SAMPLE_NOT_FOUND:${sampleId}`);
    }
    this.assertNoSplitLeakageForCandidate(
      sampleId,
      split,
      existing.speakerId,
      existing.sessionId,
      existing.audioSha256,
    );
    const updated: BenchmarkAudioSample = {
      ...existing,
      split,
      updatedAtIso: new Date().toISOString(),
    };
    this.samples.set(sampleId, updated);
    this.appendDatasetLog(actorId, 'ASSIGN_SPLIT', `Assigned ${sampleId} -> ${split}`, sampleId);
    return updated;
  }

  /**
   * Automatically partitions speakers & recording sessions cleanly across TRAIN / VALIDATION / TEST
   * without any speaker or session crossing split boundaries (connected-component grouping).
   */
  public autoAssignDisjointSplits(params?: {
    readonly trainRatio?: number;
    readonly valRatio?: number;
    readonly actorId?: string;
  }): SplitIntegrityReport {
    const trainRatio = params?.trainRatio ?? 0.6;
    const valRatio = params?.valRatio ?? 0.2;
    const all = this.listSamples();
    if (all.length === 0) return this.validateDatasetSplitIntegrity();

    // Group connected components sharing either speakerId or sessionId
    const parent = new Map<string, string>();
    const find = (x: string): string => {
      const p = parent.get(x) ?? x;
      if (p === x) return x;
      const root = find(p);
      parent.set(x, root);
      return root;
    };
    const union = (a: string, b: string) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(rb, ra);
    };

    const bySpeaker = new Map<string, string>();
    const bySession = new Map<string, string>();
    const bySha = new Map<string, string>();
    for (const s of all) {
      parent.set(s.sampleId, s.sampleId);
      const sp = bySpeaker.get(s.speakerId);
      if (sp) union(sp, s.sampleId);
      else bySpeaker.set(s.speakerId, s.sampleId);

      const se = bySession.get(s.sessionId);
      if (se) union(se, s.sampleId);
      else bySession.set(s.sessionId, s.sampleId);

      const sh = bySha.get(s.audioSha256);
      if (sh) union(sh, s.sampleId);
      else bySha.set(s.audioSha256, s.sampleId);
    }

    const groups = new Map<string, BenchmarkAudioSample[]>();
    for (const s of all) {
      const root = find(s.sampleId);
      const list = groups.get(root) ?? [];
      list.push(s);
      groups.set(root, list);
    }

    const sortedGroups = Array.from(groups.values()).sort((a, b) => b.length - a.length);
    const total = all.length;
    let trainCount = 0;
    let valCount = 0;
    let testCount = 0;

    for (const grp of sortedGroups) {
      let chosen: DatasetSplitRole;
      if (testCount / total < Math.max(0.15, 1 - trainRatio - valRatio) && sortedGroups.length >= 2) {
        chosen = 'TEST';
        testCount += grp.length;
      } else if (valCount / total < valRatio && sortedGroups.length >= 3) {
        chosen = 'VALIDATION';
        valCount += grp.length;
      } else {
        chosen = 'TRAIN';
        trainCount += grp.length;
      }
      for (const item of grp) {
        this.samples.set(item.sampleId, {
          ...item,
          split: chosen,
          updatedAtIso: new Date().toISOString(),
        });
      }
    }

    this.appendDatasetLog(
      params?.actorId ?? 'split_planner',
      'AUTO_DISJOINT_SPLIT',
      `Partitioned ${sortedGroups.length} speaker/session group(s): TRAIN=${trainCount}, VAL=${valCount}, TEST=${testCount}`,
    );
    return this.validateDatasetSplitIntegrity();
  }

  public validateDatasetSplitIntegrity(sampleIds?: readonly string[]): SplitIntegrityReport {
    const items = (sampleIds ? sampleIds.map((id) => this.samples.get(id)).filter((s): s is BenchmarkAudioSample => Boolean(s)) : this.listSamples());
    const splitCounts: Record<DatasetSplitRole, number> = {
      UNASSIGNED: 0,
      TRAIN: 0,
      VALIDATION: 0,
      TEST: 0,
    };

    const speakerMap = new Map<string, { splits: Set<DatasetSplitRole>; sampleIds: string[] }>();
    const sessionMap = new Map<string, { splits: Set<DatasetSplitRole>; sampleIds: string[] }>();
    const shaMap = new Map<string, { splits: Set<DatasetSplitRole>; sampleIds: string[] }>();

    for (const s of items) {
      splitCounts[s.split] += 1;
      if (s.split === 'UNASSIGNED') continue;

      const addKey = (
        map: Map<string, { splits: Set<DatasetSplitRole>; sampleIds: string[] }>,
        key: string,
      ) => {
        const entry = map.get(key) ?? { splits: new Set<DatasetSplitRole>(), sampleIds: [] };
        entry.splits.add(s.split);
        entry.sampleIds.push(s.sampleId);
        map.set(key, entry);
      };

      addKey(speakerMap, s.speakerId);
      addKey(sessionMap, s.sessionId);
      addKey(shaMap, s.audioSha256);
    }

    const extractLeaks = (
      map: Map<string, { splits: Set<DatasetSplitRole>; sampleIds: string[] }>,
    ): SplitLeakageConflict[] => {
      const leaks: SplitLeakageConflict[] = [];
      for (const [key, val] of map.entries()) {
        if (val.splits.size > 1) {
          leaks.push({
            key,
            splits: Array.from(val.splits),
            sampleIds: val.sampleIds,
          });
        }
      }
      return leaks;
    };

    const speakerLeaks = extractLeaks(speakerMap);
    const sessionLeaks = extractLeaks(sessionMap);
    const audioHashLeaks = extractLeaks(shaMap);

    return {
      passed:
        speakerLeaks.length === 0 &&
        sessionLeaks.length === 0 &&
        audioHashLeaks.length === 0,
      speakerLeaks,
      sessionLeaks,
      audioHashLeaks,
      splitCounts,
    };
  }

  public getSample(sampleId: string): BenchmarkAudioSample | undefined {
    return this.samples.get(sampleId);
  }

  public listSamples(): BenchmarkAudioSample[] {
    return Array.from(this.samples.values());
  }

  public removeSample(sampleId: string, actorId = 'dataset_curator'): boolean {
    const existing = this.samples.get(sampleId);
    if (!existing) return false;
    this.annotations.delete(sampleId);
    const deleted = this.samples.delete(sampleId);
    if (deleted) {
      this.appendDatasetLog(actorId, 'REMOVE_SAMPLE', `Removed sample "${existing.title}"`, sampleId);
    }
    return deleted;
  }

  private buildAnnotationAudit(
    sample: BenchmarkAudioSample,
    words: readonly BenchmarkWordAnnotation[],
  ): { validationReport: GoldAnnotationValidationReport; auditReport: HumanAnnotationAuditReport } {
    const refWords: AlignmentReferenceWord[] = words.map((w) => ({
      word: w.word,
      startSec: w.startSec,
      endSec: w.endSec,
    }));
    const speechRegions = detectAcousticSpeechRegions(sample.samples, sample.sampleRateHz);
    const auditReport = auditHumanAnnotationAgainstTranscript({
      words: refWords,
      transcriptText: sample.transcriptText,
      audioDurationSec: sample.durationSec,
      speechRegions,
    });
    return {
      validationReport: auditReport.boundaryValidation,
      auditReport,
    };
  }

  public setSampleAnnotation(params: {
    readonly sampleId: string;
    readonly words: readonly {
      readonly annotationId?: string;
      readonly word: string;
      readonly startSec: number;
      readonly endSec: number;
      readonly ambiguous?: boolean;
      readonly ambiguityNote?: string;
    }[];
    readonly source: BenchmarkAnnotationSource;
    readonly annotatorId?: string;
    readonly action?: BenchmarkAnnotationChangeEvent['action'];
    readonly summary?: string;
  }): BenchmarkSampleAnnotationRecord {
    const sample = this.samples.get(params.sampleId);
    if (!sample) {
      throw new Error(`HAMTA_BENCHMARK_SAMPLE_NOT_FOUND:${params.sampleId}`);
    }
    const existing = this.annotations.get(params.sampleId);
    const annotatorId = params.annotatorId?.trim() || 'human_annotator';
    const nowIso = new Date().toISOString();
    const sortedInput = [...params.words].sort((a, b) => a.startSec - b.startSec);
    const normalizedWords: BenchmarkWordAnnotation[] = sortedInput.map((w, idx) => ({
      annotationId: w.annotationId?.trim() || `ann_${params.sampleId}_${idx + 1}`,
      word: w.word,
      startSec: Number(Number(w.startSec).toFixed(4)),
      endSec: Number(Number(w.endSec).toFixed(4)),
      annotatorId,
      updatedAtIso: nowIso,
      ...(w.ambiguous ? { ambiguous: true } : {}),
      ...(w.ambiguityNote?.trim() ? { ambiguityNote: w.ambiguityNote.trim() } : {}),
    }));

    const { validationReport, auditReport } = this.buildAnnotationAudit(sample, normalizedWords);

    const wasApprovedGold = existing?.reviewState === 'APPROVED_GOLD';
    const nextRevision = (existing?.revisionNumber ?? 0) + 1;
    const action: BenchmarkAnnotationChangeEvent['action'] = wasApprovedGold
      ? 'FORKED_FROM_APPROVED_GOLD'
      : params.action ?? (existing ? 'EDITED' : 'CREATED');

    const event: BenchmarkAnnotationChangeEvent = {
      eventId: `ann_evt_${Date.now()}_${nextRevision}`,
      timestampIso: nowIso,
      actorId: annotatorId,
      action,
      revisionNumber: nextRevision,
      summary:
        params.summary ??
        (wasApprovedGold
          ? `Forked draft rev.${nextRevision} while preserving immutable Gold v${existing?.activeGoldVersion ?? 1}`
          : `Updated ${normalizedWords.length} word boundary interval(s)`),
    };

    const record: BenchmarkSampleAnnotationRecord = {
      sampleId: params.sampleId,
      words: normalizedWords,
      source: params.source,
      reviewState: 'DRAFT',
      primaryAnnotatorId: annotatorId,
      reviewerId: undefined,
      reviewNotes: undefined,
      approvedAtIso: undefined,
      revisionNumber: nextRevision,
      activeGoldVersion: existing?.activeGoldVersion ?? null,
      goldHistory: existing?.goldHistory ?? [],
      changeHistory: [...(existing?.changeHistory ?? []), event],
      validationReport,
      auditReport,
    };
    this.annotations.set(params.sampleId, record);
    return record;
  }

  public applyBatchShiftToWords(params: {
    readonly sampleId: string;
    readonly annotationIds: readonly string[];
    readonly deltaMs: number;
    readonly target?: 'BOTH' | 'START_ONLY' | 'END_ONLY';
    readonly annotatorId?: string;
  }): BenchmarkSampleAnnotationRecord {
    const existing = this.annotations.get(params.sampleId);
    const sample = this.samples.get(params.sampleId);
    if (!existing || !sample) {
      throw new Error(`HAMTA_BENCHMARK_ANNOTATION_MISSING:${params.sampleId}`);
    }
    const idSet = new Set(params.annotationIds);
    const deltaSec = params.deltaMs / 1000;
    const target = params.target ?? 'BOTH';

    const nextWords = existing.words.map((w) => {
      if (!idSet.has(w.annotationId)) return w;
      let startSec = w.startSec;
      let endSec = w.endSec;
      if (target === 'BOTH' || target === 'START_ONLY') {
        startSec = Math.max(0, Math.min(sample.durationSec - 0.005, startSec + deltaSec));
      }
      if (target === 'BOTH' || target === 'END_ONLY') {
        endSec = Math.max(startSec + 0.005, Math.min(sample.durationSec, endSec + deltaSec));
      }
      return {
        ...w,
        startSec: Number(startSec.toFixed(4)),
        endSec: Number(endSec.toFixed(4)),
      };
    });

    return this.setSampleAnnotation({
      sampleId: params.sampleId,
      words: nextWords,
      source: existing.source,
      annotatorId: params.annotatorId ?? existing.primaryAnnotatorId,
      action: 'BATCH_SHIFT',
      summary: `Batch shifted ${idSet.size} word(s) (${target}) by ${params.deltaMs >= 0 ? '+' : ''}${params.deltaMs}ms`,
    });
  }

  public importTextGridAnnotation(params: {
    readonly sampleId: string;
    readonly textGridContent: string;
    readonly source?: 'EXTERNAL_TEXTGRID' | 'HUMAN_ANNOTATOR';
    readonly annotatorId?: string;
    readonly preferredTierNames?: readonly string[];
  }): BenchmarkSampleAnnotationRecord {
    const parsed = parsePraatTextGrid(params.textGridContent);
    const words = extractWordsFromTextGrid(parsed, params.preferredTierNames);
    return this.setSampleAnnotation({
      sampleId: params.sampleId,
      words,
      source: params.source ?? 'EXTERNAL_TEXTGRID',
      annotatorId: params.annotatorId ?? 'textgrid_import',
      action: 'IMPORTED_TEXTGRID',
      summary: `Imported ${words.length} intervals from Praat TextGrid`,
    });
  }

  public submitAnnotationForReview(
    sampleId: string,
    actorId?: string,
  ): BenchmarkSampleAnnotationRecord {
    const existing = this.annotations.get(sampleId);
    const sample = this.samples.get(sampleId);
    if (!existing || !sample) {
      throw new Error(`HAMTA_BENCHMARK_ANNOTATION_MISSING:${sampleId}`);
    }
    const { validationReport, auditReport } = this.buildAnnotationAudit(sample, existing.words);
    if (!validationReport.valid) {
      throw new Error(
        `HAMTA_BENCHMARK_INVALID_ANNOTATION_FOR_REVIEW:${validationReport.errors.join('; ')}`,
      );
    }
    if (auditReport.punctuationTokensInAnnotation.length > 0) {
      throw new Error(
        `HAMTA_BENCHMARK_INVALID_ANNOTATION_FOR_REVIEW:Punctuation tokens must not be annotated as speech intervals (${auditReport.punctuationTokensInAnnotation.join(', ')})`,
      );
    }
    if (
      sample.transcriptText.trim().length > 0 &&
      (auditReport.missingWords.length > 0 || auditReport.extraWords.length > 0)
    ) {
      throw new Error(
        `HAMTA_BENCHMARK_INVALID_ANNOTATION_FOR_REVIEW:Transcript alignment mismatch (missing=[${auditReport.missingWords.join(', ')}], extra=[${auditReport.extraWords.join(', ')}])`,
      );
    }

    const nowIso = new Date().toISOString();
    const updated: BenchmarkSampleAnnotationRecord = {
      ...existing,
      reviewState: 'IN_REVIEW',
      validationReport,
      auditReport,
      changeHistory: [
        ...existing.changeHistory,
        {
          eventId: `ann_evt_${Date.now()}`,
          timestampIso: nowIso,
          actorId: actorId?.trim() || existing.primaryAnnotatorId,
          action: 'SUBMITTED_FOR_REVIEW',
          revisionNumber: existing.revisionNumber,
          summary: `Submitted rev.${existing.revisionNumber} for independent Gold review`,
        },
      ],
    };
    this.annotations.set(sampleId, updated);
    this.appendDatasetLog(
      actorId?.trim() || existing.primaryAnnotatorId,
      'SUBMIT_ANNOTATION_REVIEW',
      `Submitted ${sampleId} rev.${existing.revisionNumber} for review`,
      sampleId,
    );
    return updated;
  }

  public approveGoldAnnotation(params: {
    readonly sampleId: string;
    readonly reviewerId: string;
    readonly notes?: string;
  }): BenchmarkSampleAnnotationRecord {
    const existing = this.annotations.get(params.sampleId);
    const sample = this.samples.get(params.sampleId);
    if (!existing || !sample) {
      throw new Error(`HAMTA_BENCHMARK_ANNOTATION_MISSING:${params.sampleId}`);
    }
    if (
      existing.source === 'SYNTHETIC_FIXTURE' ||
      existing.source === 'HAMTA_MODEL_OUTPUT'
    ) {
      throw new Error(
        `HAMTA_BENCHMARK_GOLD_APPROVAL_BLOCKED_NON_HUMAN_SOURCE:${existing.source}`,
      );
    }
    const reviewerId = params.reviewerId.trim();
    if (!reviewerId) {
      throw new Error('HAMTA_BENCHMARK_REVIEWER_ID_REQUIRED');
    }
    if (reviewerId === existing.primaryAnnotatorId) {
      throw new Error(
        `HAMTA_BENCHMARK_SELF_APPROVAL_FORBIDDEN: Reviewer "${reviewerId}" must be independent from Annotator "${existing.primaryAnnotatorId}".`,
      );
    }

    const { validationReport, auditReport } = this.buildAnnotationAudit(sample, existing.words);
    if (!validationReport.valid) {
      throw new Error(
        `HAMTA_BENCHMARK_GOLD_APPROVAL_INVALID_BOUNDARIES:${validationReport.errors.join('; ')}`,
      );
    }
    if (!auditReport.readyForGoldApproval && sample.transcriptText.trim().length > 0) {
      throw new Error(
        `HAMTA_BENCHMARK_GOLD_APPROVAL_INCOMPLETE: missing=[${auditReport.missingWords.join(', ')}] extra=[${auditReport.extraWords.join(', ')}]`,
      );
    }

    const nowIso = new Date().toISOString();
    const versionNumber = existing.goldHistory.length + 1;
    const frozenWords: BenchmarkWordAnnotation[] = existing.words.map((w) => ({ ...w }));
    const annotationSha256 = hashTextSha256(
      JSON.stringify(
        frozenWords.map((w) => ({ word: w.word, startSec: w.startSec, endSec: w.endSec })),
      ),
    );
    const goldEntry: BenchmarkGoldVersionRecord = {
      versionNumber,
      words: frozenWords,
      source: existing.source,
      annotatorId: existing.primaryAnnotatorId,
      reviewerId,
      reviewNotes: params.notes?.trim() || undefined,
      approvedAtIso: nowIso,
      annotationSha256,
    };

    const updated: BenchmarkSampleAnnotationRecord = {
      ...existing,
      reviewState: 'APPROVED_GOLD',
      reviewerId,
      reviewNotes: params.notes?.trim() || undefined,
      approvedAtIso: nowIso,
      activeGoldVersion: versionNumber,
      goldHistory: [...existing.goldHistory, goldEntry],
      changeHistory: [
        ...existing.changeHistory,
        {
          eventId: `ann_evt_${Date.now()}`,
          timestampIso: nowIso,
          actorId: reviewerId,
          action: 'APPROVED_GOLD',
          revisionNumber: existing.revisionNumber,
          summary: `Approved immutable Gold v${versionNumber} (SHA256:${annotationSha256.slice(0, 10)})`,
        },
      ],
      validationReport,
      auditReport,
    };
    this.annotations.set(params.sampleId, updated);
    this.appendDatasetLog(
      reviewerId,
      'APPROVE_GOLD_ANNOTATION',
      `Approved Gold v${versionNumber} for ${params.sampleId}`,
      params.sampleId,
    );
    return updated;
  }

  public rejectAnnotation(params: {
    readonly sampleId: string;
    readonly reviewerId: string;
    readonly reason: string;
  }): BenchmarkSampleAnnotationRecord {
    const existing = this.annotations.get(params.sampleId);
    if (!existing) {
      throw new Error(`HAMTA_BENCHMARK_ANNOTATION_MISSING:${params.sampleId}`);
    }
    const reviewerId = params.reviewerId.trim() || 'reviewer';
    const reason = params.reason.trim() || 'Rejected in review';
    const nowIso = new Date().toISOString();
    const updated: BenchmarkSampleAnnotationRecord = {
      ...existing,
      reviewState: 'REJECTED',
      reviewerId,
      reviewNotes: reason,
      changeHistory: [
        ...existing.changeHistory,
        {
          eventId: `ann_evt_${Date.now()}`,
          timestampIso: nowIso,
          actorId: reviewerId,
          action: 'REJECTED',
          revisionNumber: existing.revisionNumber,
          summary: `Rejected rev.${existing.revisionNumber}: ${reason}`,
        },
      ],
    };
    this.annotations.set(params.sampleId, updated);
    this.appendDatasetLog(reviewerId, 'REJECT_ANNOTATION', `Rejected ${params.sampleId}: ${reason}`, params.sampleId);
    return updated;
  }

  public getAnnotation(sampleId: string): BenchmarkSampleAnnotationRecord | undefined {
    return this.annotations.get(sampleId);
  }

  public restoreAnnotationRecord(record: BenchmarkSampleAnnotationRecord): void {
    const sample = this.samples.get(record.sampleId);
    if (!sample) return;
    if (
      record.reviewState === 'APPROVED_GOLD' &&
      (record.source === 'SYNTHETIC_FIXTURE' || record.source === 'HAMTA_MODEL_OUTPUT')
    ) {
      throw new Error(`HAMTA_BENCHMARK_GOLD_APPROVAL_BLOCKED_NON_HUMAN_SOURCE:${record.source}`);
    }
    if (
      record.reviewState === 'APPROVED_GOLD' &&
      record.reviewerId &&
      record.reviewerId === record.primaryAnnotatorId
    ) {
      throw new Error('HAMTA_BENCHMARK_SELF_APPROVAL_FORBIDDEN');
    }

    const { validationReport, auditReport } = this.buildAnnotationAudit(sample, record.words);
    let goldHistory = record.goldHistory ?? [];
    let activeGoldVersion = record.activeGoldVersion ?? null;

    // Support direct Cursor-edited APPROVED_GOLD annotation JSON where goldHistory was not pre-built
    if (
      record.reviewState === 'APPROVED_GOLD' &&
      goldHistory.length === 0 &&
      validationReport.valid &&
      record.reviewerId &&
      record.reviewerId.trim().length > 0
    ) {
      const frozenWords: BenchmarkWordAnnotation[] = record.words.map((w) => ({ ...w }));
      const annotationSha256 = hashTextSha256(
        JSON.stringify(
          frozenWords.map((w) => ({ word: w.word, startSec: w.startSec, endSec: w.endSec })),
        ),
      );
      const versionNumber = activeGoldVersion ?? 1;
      goldHistory = [
        {
          versionNumber,
          words: frozenWords,
          source: record.source,
          annotatorId: record.primaryAnnotatorId || 'human_annotator',
          reviewerId: record.reviewerId.trim(),
          reviewNotes: record.reviewNotes,
          approvedAtIso: record.approvedAtIso || new Date().toISOString(),
          annotationSha256,
        },
      ];
      activeGoldVersion = versionNumber;
    }

    this.annotations.set(record.sampleId, {
      ...record,
      goldHistory,
      activeGoldVersion,
      validationReport: record.validationReport ?? validationReport,
      auditReport: record.auditReport ?? auditReport,
    });
  }

  /**
   * Returns the latest immutable `APPROVED_GOLD` words for a sample even if an annotator
   * has subsequently forked a newer `DRAFT` revision! Returns `null` if no version has been approved.
   */
  public getLatestApprovedGoldVersion(sampleId: string): BenchmarkGoldVersionRecord | null {
    const ann = this.annotations.get(sampleId);
    if (!ann || ann.goldHistory.length === 0) return null;
    return ann.goldHistory[ann.goldHistory.length - 1];
  }

  public createDatasetSnapshot(params: {
    readonly datasetId?: string;
    readonly name: string;
    readonly version: string;
    readonly description?: string;
    readonly sampleIds?: readonly string[];
  }): BenchmarkDatasetSnapshot {
    const targetIds = (
      params.sampleIds && params.sampleIds.length > 0
        ? params.sampleIds
        : Array.from(this.samples.keys())
    ).filter((id) => this.samples.has(id));

    let approvedGoldCount = 0;
    let draftOrReviewCount = 0;
    let syntheticOrSelfCount = 0;
    const digestParts: string[] = [];

    for (const id of [...targetIds].sort()) {
      const sample = this.samples.get(id)!;
      const ann = this.annotations.get(id);
      const approvedGold = this.getLatestApprovedGoldVersion(id);
      if (ann) {
        if (ann.source === 'SYNTHETIC_FIXTURE' || ann.source === 'HAMTA_MODEL_OUTPUT') {
          syntheticOrSelfCount += 1;
        }
        if (approvedGold !== null) {
          approvedGoldCount += 1;
        } else {
          draftOrReviewCount += 1;
        }
      }
      const annSummary = ann
        ? `${ann.source}:${ann.reviewState}:goldV${approvedGold?.versionNumber ?? 0}:${ann.words
            .map((w) => `${w.word}@${w.startSec.toFixed(4)}-${w.endSec.toFixed(4)}`)
            .join('|')}`
        : 'NO_ANN';
      digestParts.push(
        `${sample.sampleId}:${sample.split}:${sample.speakerId}:${sample.sessionId}:${sample.audioSha256}:${hashTextSha256(sample.transcriptText)}:${hashTextSha256(annSummary)}`,
      );
    }

    const splitIntegrity = this.validateDatasetSplitIntegrity(targetIds);
    const version = params.version.trim() || '1.0.0';
    const snapshotSha256 = hashTextSha256(`${params.name}:${version}:${digestParts.join('\n')}`);
    const datasetId = params.datasetId?.trim() || `ds_${snapshotSha256.slice(0, 10)}`;

    const snapshot: BenchmarkDatasetSnapshot = {
      datasetId,
      name: params.name.trim() || 'Persian Alignment Benchmark Dataset',
      version,
      description: params.description?.trim() || '',
      createdAtIso: new Date().toISOString(),
      snapshotSha256,
      sampleIds: targetIds,
      approvedGoldCount,
      draftOrReviewCount,
      syntheticOrSelfCount,
      splitIntegrity,
      goldCorpusStatus: inspectGoldCorpusStatus(approvedGoldCount),
    };
    this.snapshots.set(`${snapshot.datasetId}@${snapshot.version}`, snapshot);
    this.appendDatasetLog(
      'dataset_curator',
      'FREEZE_SNAPSHOT',
      `Created snapshot ${snapshot.name}@${snapshot.version} (${targetIds.length} samples, ${approvedGoldCount} gold)`,
    );
    return snapshot;
  }

  public listSnapshots(): BenchmarkDatasetSnapshot[] {
    return Array.from(this.snapshots.values());
  }

  public async runBenchmark(params: {
    readonly snapshot?: BenchmarkDatasetSnapshot;
    readonly sampleIds?: readonly string[];
    readonly splitFilter?: DatasetSplitRole | 'ALL';
    readonly onlyApprovedGold?: boolean;
    readonly strategies: readonly BenchmarkStrategyId[];
    readonly engine?: HamtaAlignmentEngine;
    readonly abortSignal?: AbortSignal;
    readonly onProgress?: (progress: {
      readonly completedSteps: number;
      readonly totalSteps: number;
      readonly sampleId: string;
      readonly strategyId: BenchmarkStrategyId;
    }) => void;
  }): Promise<BenchmarkRunSummary> {
    const tRunStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const onlyApprovedGold = params.onlyApprovedGold ?? true;
    const snapshot =
      params.snapshot ??
      this.createDatasetSnapshot({
        name: 'Ad-hoc Benchmark Snapshot',
        version: `adhoc-${Date.now()}`,
        sampleIds: params.sampleIds,
      });

    const splitFilter = params.splitFilter ?? 'ALL';
    const splitCandidates = snapshot.sampleIds.filter((id) => {
      const s = this.samples.get(id);
      if (!s) return false;
      return splitFilter === 'ALL' || s.split === splitFilter;
    });

    const excludedCounts = {
      draft: 0,
      inReview: 0,
      rejected: 0,
      noAnnotation: 0,
      syntheticFixture: 0,
    };

    const filteredIds = splitCandidates.filter((id) => {
      if (!onlyApprovedGold) return true;
      const ann = this.annotations.get(id);
      if (!ann) {
        excludedCounts.noAnnotation += 1;
        return false;
      }
      if (ann.source === 'SYNTHETIC_FIXTURE' || ann.source === 'HAMTA_MODEL_OUTPUT') {
        excludedCounts.syntheticFixture += 1;
        return false;
      }
      const approved = this.getLatestApprovedGoldVersion(id);
      if (approved !== null) {
        return true;
      }
      if (ann.reviewState === 'IN_REVIEW') excludedCounts.inReview += 1;
      else if (ann.reviewState === 'REJECTED') excludedCounts.rejected += 1;
      else excludedCounts.draft += 1;
      return false;
    });

    const engine = params.engine ?? new HamtaAlignmentEngine();
    const strategies: readonly BenchmarkStrategyId[] =
      params.strategies.length > 0 ? params.strategies : ['CTC_VITERBI'];
    const totalSteps = filteredIds.length * strategies.length;
    let completedSteps = 0;
    let cancelled = false;
    const sampleRuns: BenchmarkSampleRunEntry[] = [];

    const resolveTimingProvenance = (
      backendMode: AlignmentBackendMode,
      granularity: AlignmentGranularity,
    ): { readonly cls: TimingProvenanceClass; readonly notice: string } => {
      if (backendMode === 'CTC_VITERBI_LOGPROBS' && granularity === 'WORD_LEVEL') {
        return {
          cls: 'ACOUSTIC_WORD_LEVEL',
          notice: 'Acoustic word-level CTC Viterbi frame posteriors',
        };
      }
      if (backendMode === 'TRANSDUCER_TOKEN_EMISSION_LATTICE') {
        return {
          cls: 'SEGMENT_ANCHORED_OR_ESTIMATED',
          notice: 'ESTIMATED: RNN-T token emission lattice (decoder delay; not exact phoneme bounds)',
        };
      }
      if (backendMode === 'ACOUSTIC_VAD_ANCHORED_SEGMENT' || granularity === 'SEGMENT_LEVEL') {
        return {
          cls: 'SEGMENT_ANCHORED_OR_ESTIMATED',
          notice: 'SEGMENT_LEVEL: Acoustic VAD utterance anchor (NOT acoustic word-level)',
        };
      }
      return {
        cls: 'UNALIGNED',
        notice: 'UNALIGNED: No acoustic timing resolved',
      };
    };

    for (const sampleId of filteredIds) {
      const sample = this.samples.get(sampleId);
      if (!sample) continue;
      const ann = this.annotations.get(sampleId);
      const immutableGold = this.getLatestApprovedGoldVersion(sampleId);
      const refWords: readonly AlignmentReferenceWord[] = immutableGold
        ? immutableGold.words
        : ann
          ? ann.words
          : [];
      const evalSource: AlignmentEvaluationMetrics['evaluationSource'] = immutableGold
        ? immutableGold.source === 'EXTERNAL_TEXTGRID'
          ? 'EXTERNAL_GOLD_TEXTGRID'
          : 'HUMAN_ANNOTATED_GOLD_CORPUS'
        : 'SYNTHETIC_CONTROLLED_CTC_FIXTURE';

      for (const strategyId of strategies) {
        if (params.abortSignal?.aborted) {
          cancelled = true;
          break;
        }

        const ctcEv = strategyId === 'CTC_VITERBI' ? sample.ctcEvidence : undefined;
        const rnntEv = strategyId === 'TRANSDUCER_LATTICE' ? sample.transducerEvidence : undefined;

        const modelConfigSummary =
          strategyId === 'CTC_VITERBI'
            ? ctcEv
              ? `CTC stride=${(ctcEv.frameStrideSec * 1000).toFixed(1)}ms, blankId=${ctcEv.blankId}, vocab=${ctcEv.charToVocabId.size}`
              : 'NO_CTC_WEIGHTS_LOADED -> falls back to honest VAD segment'
            : strategyId === 'TRANSDUCER_LATTICE'
              ? rnntEv
                ? `RNN-T stride=${(rnntEv.frameStrideSec * 1000).toFixed(1)}ms, tokens=${rnntEv.tokens.length}`
                : 'NO_TRANSDUCER_WEIGHTS_LOADED -> falls back to honest VAD segment'
              : '20ms RMS + spectral-flatness acoustic VAD segment anchor';

        const request: AlignmentRequestInput = {
          requestId: `bench_${snapshot.datasetId}_${sample.sampleId}_${strategyId}`,
          audioId: sample.sampleId,
          audioSha256: sample.audioSha256,
          audioSamples: sample.samples,
          sampleRateHz: sample.sampleRateHz,
          transcriptText: sample.transcriptText,
          transcriptRevisionId: `rev_${sample.sampleId}_${ann?.revisionNumber ?? 0}`,
          transcriptLayer:
            sample.transcriptSource === 'INDEPENDENT_SCRIPT'
              ? 'INDEPENDENT_SCRIPT'
              : sample.transcriptSource === 'USER_CORRECTED'
                ? 'USER_CORRECTED'
                : 'VERBATIM',
          transcriptOrigin:
            sample.transcriptSource === 'SHAHAB_ASR'
              ? 'SHAHAB_ASR'
              : sample.transcriptSource === 'USER_CORRECTED'
                ? 'USER_CORRECTED'
                : 'INDEPENDENT_SCRIPT',
          evaluationCategory: sample.category,
          ctcEvidence: ctcEv,
          transducerEvidence: rnntEv,
          abortSignal: params.abortSignal,
        };

        try {
          const result = await engine.alignAsync(request, {
            abortSignal: params.abortSignal,
          });
          const report = evaluateHamtaComprehensive({
            result,
            referenceWords: refWords,
            datasetLabel: `${snapshot.name}@${snapshot.version}:${sample.sampleId}`,
            evaluationSource: evalSource,
          });
          const prov = resolveTimingProvenance(result.backendMode, result.effectiveGranularity);
          const failureReason =
            result.mismatchSuspected
              ? result.mismatchReasons[0] ?? 'TRANSCRIPT_MISMATCH_SUSPECTED'
              : result.effectiveGranularity === 'SEGMENT_LEVEL' && strategyId !== 'VAD_SEGMENT_ANCHORED'
                ? `${strategyId} model weights unavailable on this sample; fell back honestly to SEGMENT_LEVEL`
                : report.failureCategories.includes('BOUNDARY_DRIFT_HIGH')
                  ? 'Boundary MAE exceeded 100ms'
                  : null;

          sampleRuns.push({
            sampleId: sample.sampleId,
            title: sample.title,
            category: sample.category,
            speechStyle: sample.speechStyle,
            split: sample.split,
            sampleRateHz: sample.sampleRateHz,
            strategyId,
            reviewState: immutableGold ? 'APPROVED_GOLD' : (ann?.reviewState ?? 'NO_ANNOTATION'),
            goldVerified: report.goldVerified,
            goldVersionUsed: immutableGold?.versionNumber ?? null,
            reviewerId: immutableGold?.reviewerId ?? ann?.reviewerId,
            approvedAtIso: immutableGold?.approvedAtIso ?? ann?.approvedAtIso,
            backendMode: result.backendMode,
            effectiveGranularity: result.effectiveGranularity,
            timingClass: result.timingClass ?? 'UNALIGNED',
            timingProvenanceClass: prov.cls,
            timingProvenanceNotice: prov.notice,
            alignmentStatus: result.overallStatus,
            modelId: result.modelId,
            modelRevision: result.modelRevision,
            modelConfigSummary,
            latencyMs: result.latencyMs,
            failureReason,
            report,
          });
        } catch (err) {
          if (params.abortSignal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
            cancelled = true;
            break;
          }
          const message = err instanceof Error ? err.message : String(err);
          const fallbackEmpty = engine.submitAlignment({
            ...request,
            audioSamples: new Float32Array(0),
            ctcEvidence: undefined,
            transducerEvidence: undefined,
          });
          const report = evaluateHamtaComprehensive({
            result: fallbackEmpty,
            referenceWords: refWords,
            datasetLabel: `${snapshot.name}@${snapshot.version}:${sample.sampleId}`,
            evaluationSource: evalSource,
          });
          sampleRuns.push({
            sampleId: sample.sampleId,
            title: sample.title,
            category: sample.category,
            speechStyle: sample.speechStyle,
            split: sample.split,
            sampleRateHz: sample.sampleRateHz,
            strategyId,
            reviewState: immutableGold ? 'APPROVED_GOLD' : (ann?.reviewState ?? 'NO_ANNOTATION'),
            goldVerified: false,
            goldVersionUsed: immutableGold?.versionNumber ?? null,
            reviewerId: immutableGold?.reviewerId ?? ann?.reviewerId,
            approvedAtIso: immutableGold?.approvedAtIso ?? ann?.approvedAtIso,
            backendMode: fallbackEmpty.backendMode,
            effectiveGranularity: fallbackEmpty.effectiveGranularity,
            timingClass: fallbackEmpty.timingClass ?? 'UNALIGNED',
            timingProvenanceClass: 'UNALIGNED',
            timingProvenanceNotice: 'UNALIGNED: Execution error occurred',
            alignmentStatus: 'ALIGNMENT_FAILED',
            modelId: fallbackEmpty.modelId,
            modelRevision: fallbackEmpty.modelRevision,
            modelConfigSummary,
            latencyMs: 0,
            failureReason: message,
            report,
            error: message,
          });
        }

        completedSteps += 1;
        params.onProgress?.({
          completedSteps,
          totalSteps,
          sampleId: sample.sampleId,
          strategyId,
        });
      }
      if (cancelled) break;
    }

    const strategySummaries: Partial<
      Record<BenchmarkStrategyId, BenchmarkStrategyAggregateMetrics>
    > = {};

    for (const strategyId of strategies) {
      const entries = sampleRuns.filter((e) => e.strategyId === strategyId);
      if (entries.length === 0) continue;
      const failureCounts = emptyFailureCounts();
      const bucketTotals = [0, 0, 0, 0, 0];

      for (const entry of entries) {
        for (const cat of entry.report.failureCategories) {
          failureCounts[cat] = (failureCounts[cat] ?? 0) + 1;
        }
        entry.report.boundaryDistribution.forEach((b, bIdx) => {
          bucketTotals[bIdx] += b.count;
        });
      }

      const boundaryDistribution: BoundaryDistributionBucket[] = [
        { label: '0-20ms', minMs: 0, maxMs: 20, count: bucketTotals[0] },
        { label: '20-50ms', minMs: 20, maxMs: 50, count: bucketTotals[1] },
        { label: '50-100ms', minMs: 50, maxMs: 100, count: bucketTotals[2] },
        { label: '100-150ms', minMs: 100, maxMs: 150, count: bucketTotals[3] },
        { label: '>150ms', minMs: 150, maxMs: null, count: bucketTotals[4] },
      ];

      const toleranceSummary: BenchmarkToleranceSummary[] = BENCHMARK_TOLERANCES_MS.map((tol) => {
        const rows = entries
          .map((e) => e.report.toleranceBreakdown.find((tb) => tb.toleranceMs === tol))
          .filter((r): r is NonNullable<typeof r> => Boolean(r));
        return {
          toleranceMs: tol,
          meanPrecision: meanOrNull(rows.map((r) => r.precision)) ?? 0,
          meanRecall: meanOrNull(rows.map((r) => r.recall)) ?? 0,
          meanF1: meanOrNull(rows.map((r) => r.f1)) ?? 0,
        };
      });

      const categoryBreakdown = this.computeCategoryBreakdown(entries);
      const metricsList = entries.map((e) => e.report.metrics);
      const failedSamples = entries.filter(
        (e) =>
          Boolean(e.error) ||
          e.alignmentStatus === 'ALIGNMENT_FAILED' ||
          e.alignmentStatus === 'TRANSCRIPT_MISMATCH_SUSPECTED' ||
          (strategyId !== 'VAD_SEGMENT_ANCHORED' && e.report.metrics.alignedWordCount === 0),
      ).length;

      const hasAcousticWordLevel = entries.some(
        (e) => e.timingProvenanceClass === 'ACOUSTIC_WORD_LEVEL',
      );
      const hasTransducerLattice = entries.some(
        (e) => e.backendMode === 'TRANSDUCER_TOKEN_EMISSION_LATTICE',
      );
      const strategyAvailability: StrategyExecutionAvailability =
        strategyId === 'VAD_SEGMENT_ANCHORED'
          ? 'RUNNABLE_BASELINE'
          : (strategyId === 'CTC_VITERBI' && hasAcousticWordLevel) ||
              (strategyId === 'TRANSDUCER_LATTICE' && hasTransducerLattice)
            ? 'EXECUTED_WITH_EVIDENCE'
            : 'UNAVAILABLE_MISSING_WEIGHTS';

      const timingProvenanceClass: TimingProvenanceClass = hasAcousticWordLevel
        ? 'ACOUSTIC_WORD_LEVEL'
        : entries.some((e) => e.timingProvenanceClass === 'SEGMENT_ANCHORED_OR_ESTIMATED')
          ? 'SEGMENT_ANCHORED_OR_ESTIMATED'
          : 'UNALIGNED';

      const segEvals = entries
        .map((e) => e.report.segmentAnchorEval)
        .filter((s): s is NonNullable<typeof s> => Boolean(s));

      strategySummaries[strategyId] = {
        strategyId,
        strategyAvailability,
        timingProvenanceClass,
        sampleCount: entries.length,
        goldSampleCount: entries.filter((e) => e.goldVerified).length,
        measuredWordErrorSampleCount: metricsList.filter((m) => m.boundaryMaeMs !== null).length,
        meanOnsetMaeMs: meanOrNull(metricsList.map((m) => m.onsetMaeMs)),
        meanOffsetMaeMs: meanOrNull(metricsList.map((m) => m.offsetMaeMs)),
        meanBoundaryMaeMs: meanOrNull(metricsList.map((m) => m.boundaryMaeMs)),
        medianBoundaryErrorMs: meanOrNull(metricsList.map((m) => m.boundaryMedianAbsErrorMs)),
        p90BoundaryErrorMs: meanOrNull(metricsList.map((m) => m.boundaryP90AbsErrorMs)),
        p95BoundaryErrorMs: meanOrNull(metricsList.map((m) => m.boundaryP95AbsErrorMs)),
        maxBoundaryErrorMs: maxOrNull(metricsList.map((m) => m.maxErrorMs)),
        stdDevBoundaryErrorMs: meanOrNull(metricsList.map((m) => m.stdDevMs)),
        meanDurationMaeMs: meanOrNull(metricsList.map((m) => m.durationMaeMs)),
        meanWordIou: meanOrNull(entries.map((e) => e.report.meanWordIou)),
        meanCoverageRatio: meanOrNull(metricsList.map((m) => m.coverageRatio)) ?? 0,
        meanMissingWordRate: meanOrNull(entries.map((e) => e.report.missingWordRate)) ?? 0,
        totalOmittedWordCount: entries.reduce((sum, e) => sum + e.report.omittedWords.length, 0),
        totalInsertedWordCount: entries.reduce((sum, e) => sum + e.report.insertedWords.length, 0),
        totalMismatchedWordCount: entries.reduce((sum, e) => sum + e.report.mismatchedWords.length, 0),
        totalAmbiguousWordCount: entries.reduce((sum, e) => sum + e.report.ambiguousWords.length, 0),
        meanSegmentOnsetErrorMs: meanOrNull(segEvals.map((s) => s.firstSegmentOnsetErrorMs)),
        meanSegmentOffsetErrorMs: meanOrNull(segEvals.map((s) => s.lastSegmentOffsetErrorMs)),
        meanSegmentSpanCoverageRatio: meanOrNull(segEvals.map((s) => s.speechSpanCoverageRatio)),
        failureRate: Number((failedSamples / entries.length).toFixed(4)),
        meanLatencyMs: meanOrNull(entries.map((e) => e.latencyMs)) ?? 0,
        toleranceSummary,
        boundaryDistribution,
        categoryBreakdown,
        failureCounts,
      };
    }

    const processingDurationMs = Number(
      Math.max(0.1, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - tRunStart).toFixed(2),
    );
    const summary: BenchmarkRunSummary = {
      runId: `run_${Date.now()}_${snapshot.snapshotSha256.slice(0, 8)}`,
      engineVersion: HAMTA_CONTRACT_VERSION,
      datasetId: snapshot.datasetId,
      datasetVersion: snapshot.version,
      snapshotSha256: snapshot.snapshotSha256,
      splitFilter,
      onlyApprovedGoldEnforced: onlyApprovedGold,
      excludedSamplesSummary: excludedCounts,
      hardwareRuntime: detectRuntimeLabel(),
      processingDurationMs,
      executedAtIso: new Date().toISOString(),
      goldCorpusStatus: snapshot.goldCorpusStatus,
      strategies,
      sampleRuns,
      strategySummaries,
      cancelled,
    };
    this.runs.push(summary);
    return summary;
  }

  private computeCategoryBreakdown(
    entries: readonly BenchmarkSampleRunEntry[],
  ): BenchmarkCategoryBreakdown[] {
    const categories: readonly BenchmarkErrorCategoryKey[] = [
      'SHORT_WORDS',
      'LONG_WORDS',
      'FAST_SPEECH',
      'SLOW_SPEECH',
      'INTERNAL_PAUSES',
      'CONTINUOUS_SPEECH',
      'COLLOQUIAL_SPEECH',
      'NUMERALS',
      'ZWNJ_COMPOUNDS',
      'OOV_OR_UNALIGNED',
    ];

    return categories.map((cat) => {
      const maes: number[] = [];
      const ious: number[] = [];
      for (const entry of entries) {
        for (const w of entry.report.matchedWordErrors) {
          const matches =
            (cat === 'SHORT_WORDS' && w.tags.includes('SHORT_WORD')) ||
            (cat === 'LONG_WORDS' && w.tags.includes('LONG_WORD')) ||
            (cat === 'FAST_SPEECH' && (w.tags.includes('FAST_WORD') || entry.speechStyle === 'FAST' || entry.category === 'FAST_SPEECH')) ||
            (cat === 'SLOW_SPEECH' && (w.tags.includes('SLOW_WORD') || entry.speechStyle === 'SLOW' || entry.category === 'SLOW_DELIBERATE')) ||
            (cat === 'INTERNAL_PAUSES' && w.tags.includes('INTERNAL_PAUSE_ADJACENT')) ||
            (cat === 'CONTINUOUS_SPEECH' && (w.tags.includes('CONTINUOUS_SPEECH') || entry.speechStyle === 'CONTINUOUS')) ||
            (cat === 'COLLOQUIAL_SPEECH' && (entry.speechStyle === 'COLLOQUIAL' || entry.category === 'COLLOQUIAL_CONVERSATIONAL')) ||
            (cat === 'NUMERALS' && (w.tags.includes('NUMERIC_TOKEN') || entry.category === 'NUMBERS_DATES')) ||
            (cat === 'ZWNJ_COMPOUNDS' && (w.tags.includes('ZWNJ_COMPOUND') || entry.category === 'PERSIAN_COMPOUNDS_ZWNJ')) ||
            (cat === 'OOV_OR_UNALIGNED' && w.tags.includes('OOV_OR_UNALIGNED'));
          if (matches) {
            maes.push(w.boundaryMaeMs);
            ious.push(w.iou);
          }
        }
      }

      return {
        category: cat,
        matchedWordCount: maes.length,
        meanBoundaryMaeMs: meanOrNull(maes),
        maxBoundaryErrorMs: maxOrNull(maes),
        meanWordIou: meanOrNull(ious),
      };
    });
  }

  public listRuns(): BenchmarkRunSummary[] {
    return [...this.runs];
  }

  public compareRegressionRuns(params: {
    readonly baseline: BenchmarkRunSummary;
    readonly current: BenchmarkRunSummary;
    readonly strategyId: BenchmarkStrategyId;
    readonly thresholds?: Partial<RegressionThresholds>;
  }): RegressionComparisonReport {
    const thresholds: RegressionThresholds = {
      ...DEFAULT_REGRESSION_THRESHOLDS,
      ...params.thresholds,
    };
    const baseAgg = params.baseline.strategySummaries[params.strategyId];
    const curAgg = params.current.strategySummaries[params.strategyId];
    const violations: string[] = [];

    if (!baseAgg || !curAgg) {
      violations.push(
        `Missing summary metrics for strategy ${params.strategyId} in ${!baseAgg ? 'baseline' : 'current'} run.`,
      );
      return {
        baselineRunId: params.baseline.runId,
        currentRunId: params.current.runId,
        strategyId: params.strategyId,
        passed: false,
        thresholds,
        deltas: {
          boundaryMaeDeltaMs: null,
          f1At50msDelta: null,
          coverageDelta: 0,
          missingRateDelta: 0,
        },
        violations,
      };
    }

    const boundaryMaeDeltaMs =
      baseAgg.meanBoundaryMaeMs !== null && curAgg.meanBoundaryMaeMs !== null
        ? Number((curAgg.meanBoundaryMaeMs - baseAgg.meanBoundaryMaeMs).toFixed(4))
        : null;

    const baseF1 = baseAgg.toleranceSummary.find((t) => t.toleranceMs === 50)?.meanF1 ?? null;
    const curF1 = curAgg.toleranceSummary.find((t) => t.toleranceMs === 50)?.meanF1 ?? null;
    const f1At50msDelta =
      baseF1 !== null && curF1 !== null ? Number((curF1 - baseF1).toFixed(4)) : null;

    const coverageDelta = Number((curAgg.meanCoverageRatio - baseAgg.meanCoverageRatio).toFixed(4));
    const missingRateDelta = Number(
      (curAgg.meanMissingWordRate - baseAgg.meanMissingWordRate).toFixed(4),
    );

    if (
      boundaryMaeDeltaMs !== null &&
      boundaryMaeDeltaMs > thresholds.maxBoundaryMaeDeltaMs
    ) {
      violations.push(
        `Boundary MAE regressed by +${boundaryMaeDeltaMs}ms (max allowed +${thresholds.maxBoundaryMaeDeltaMs}ms).`,
      );
    }
    if (f1At50msDelta !== null && -f1At50msDelta > thresholds.maxF1Drop50ms) {
      violations.push(
        `F1@50ms dropped by ${(-f1At50msDelta).toFixed(4)} (max allowed drop ${thresholds.maxF1Drop50ms}).`,
      );
    }
    if (-coverageDelta > thresholds.maxCoverageDrop) {
      violations.push(
        `Word coverage dropped by ${(-coverageDelta).toFixed(4)} (max allowed drop ${thresholds.maxCoverageDrop}).`,
      );
    }
    if (missingRateDelta > thresholds.maxMissingRateIncrease) {
      violations.push(
        `Missing word rate increased by +${missingRateDelta.toFixed(4)} (max allowed +${thresholds.maxMissingRateIncrease}).`,
      );
    }

    return {
      baselineRunId: params.baseline.runId,
      currentRunId: params.current.runId,
      strategyId: params.strategyId,
      passed: violations.length === 0,
      thresholds,
      deltas: {
        boundaryMaeDeltaMs,
        f1At50msDelta,
        coverageDelta,
        missingRateDelta,
      },
      violations,
    };
  }

  public exportReportJson(
    run: BenchmarkRunSummary,
    regression?: RegressionComparisonReport | null,
  ): string {
    return JSON.stringify(
      {
        schema: 'hamta.alignment.benchmark.report.v1',
        exportedAtIso: new Date().toISOString(),
        run,
        regression: regression ?? null,
      },
      null,
      2,
    );
  }

  public exportReportCsv(run: BenchmarkRunSummary): string {
    const headers = [
      'runId',
      'engineVersion',
      'datasetId',
      'datasetVersion',
      'sampleId',
      'title',
      'split',
      'category',
      'speechStyle',
      'sampleRateHz',
      'strategyId',
      'modelId',
      'alignmentStatus',
      'reviewState',
      'goldVerified',
      'goldVersionUsed',
      'reviewerId',
      'approvedAtIso',
      'backendMode',
      'effectiveGranularity',
      'timingClass',
      'timingProvenanceClass',
      'onsetMaeMs',
      'offsetMaeMs',
      'boundaryMaeMs',
      'medianBoundaryErrorMs',
      'p90BoundaryErrorMs',
      'p95BoundaryErrorMs',
      'maxErrorMs',
      'stdDevMs',
      'durationMaeMs',
      'meanWordIou',
      'wordCoverageRatio',
      'missingWordRate',
      'omittedWordCount',
      'insertedWordCount',
      'mismatchedWordCount',
      'ambiguousWordCount',
      'segmentOnsetErrorMs',
      'segmentOffsetErrorMs',
      'segmentSpanCoverageRatio',
      'f1_20ms',
      'f1_50ms',
      'f1_100ms',
      'f1_150ms',
      'latencyMs',
      'failureReason',
      'failureCategories',
    ];
    const escapeCsv = (val: unknown): string => {
      const s = val === null || val === undefined ? '' : String(val);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    const rows = [headers.join(',')];
    for (const entry of run.sampleRuns) {
      const m = entry.report.metrics;
      const seg = entry.report.segmentAnchorEval;
      const f1 = (tol: number) =>
        entry.report.toleranceBreakdown.find((t) => t.toleranceMs === tol)?.f1 ?? '';
      rows.push(
        [
          run.runId,
          run.engineVersion,
          run.datasetId,
          run.datasetVersion,
          entry.sampleId,
          entry.title,
          entry.split,
          entry.category,
          entry.speechStyle,
          entry.sampleRateHz,
          entry.strategyId,
          entry.modelId,
          entry.alignmentStatus,
          entry.reviewState,
          entry.goldVerified,
          entry.goldVersionUsed ?? '',
          entry.reviewerId ?? '',
          entry.approvedAtIso ?? '',
          entry.backendMode,
          entry.effectiveGranularity,
          entry.timingClass,
          entry.timingProvenanceClass,
          m.onsetMaeMs ?? 'NOT_MEASURED',
          m.offsetMaeMs ?? 'NOT_MEASURED',
          m.boundaryMaeMs ?? 'NOT_MEASURED',
          m.boundaryMedianAbsErrorMs ?? 'NOT_MEASURED',
          m.boundaryP90AbsErrorMs ?? 'NOT_MEASURED',
          m.boundaryP95AbsErrorMs ?? 'NOT_MEASURED',
          m.maxErrorMs ?? 'NOT_MEASURED',
          m.stdDevMs ?? 'NOT_MEASURED',
          m.durationMaeMs ?? 'NOT_MEASURED',
          entry.report.meanWordIou ?? 'NOT_MEASURED',
          m.coverageRatio,
          entry.report.missingWordRate,
          entry.report.omittedWords.length,
          entry.report.insertedWords.length,
          entry.report.mismatchedWords.length,
          entry.report.ambiguousWords.length,
          seg?.firstSegmentOnsetErrorMs ?? 'NOT_MEASURED',
          seg?.lastSegmentOffsetErrorMs ?? 'NOT_MEASURED',
          seg?.speechSpanCoverageRatio ?? 'NOT_MEASURED',
          f1(20),
          f1(50),
          f1(100),
          f1(150),
          entry.latencyMs,
          entry.failureReason ?? '',
          entry.report.failureCategories.join('|'),
        ]
          .map(escapeCsv)
          .join(','),
      );
    }
    return rows.join('\n') + '\n';
  }

  public exportReportMarkdown(
    run: BenchmarkRunSummary,
    regression?: RegressionComparisonReport | null,
  ): string {
    const lines: string[] = [
      `# HAMTA Persian Alignment Benchmark Report`,
      ``,
      `- **Run ID**: \`${run.runId}\``,
      `- **Engine Version**: \`${run.engineVersion}\``,
      `- **Dataset**: \`${run.datasetId}\` @ \`${run.datasetVersion}\` (SHA-256: \`${run.snapshotSha256.slice(0, 16)}\`)`,
      `- **Split Filter**: \`${run.splitFilter}\``,
      `- **Approved Gold Only Enforced**: ${run.onlyApprovedGoldEnforced !== false ? 'Yes' : 'No'}`,
      `- **Hardware / Runtime**: ${run.hardwareRuntime}`,
      `- **Gold Corpus Status**: \`${run.goldCorpusStatus.status}\` — ${run.goldCorpusStatus.message}`,
      `- **Executed At**: ${run.executedAtIso}`,
      `- **Cancelled**: ${run.cancelled ? 'Yes' : 'No'}`,
      ``,
      `## Strategy Comparison Summary`,
      ``,
      `| Strategy | Provenance | Samples | Gold | Onset MAE | Offset MAE | Boundary MAE | StdDev | P90 | P95 | Max | Mean IoU | Coverage | Omitted / Inserted / Amb | Failure Rate | F1@20 / 50 / 100 / 150ms |`,
      `| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |`,
    ];

    for (const sId of run.strategies) {
      const agg = run.strategySummaries[sId];
      if (!agg) continue;
      const f = (tol: number) =>
        (agg.toleranceSummary.find((t) => t.toleranceMs === tol)?.meanF1 ?? 0).toFixed(3);
      const fmt = (v: number | null) => (v === null ? 'NOT_MEASURED' : `${v.toFixed(2)}ms`);
      lines.push(
        `| ${sId} | ${agg.timingProvenanceClass} | ${agg.sampleCount} | ${agg.goldSampleCount} | ${fmt(agg.meanOnsetMaeMs)} | ${fmt(agg.meanOffsetMaeMs)} | ${fmt(agg.meanBoundaryMaeMs)} | ${fmt(agg.stdDevBoundaryErrorMs)} | ${fmt(agg.p90BoundaryErrorMs)} | ${fmt(agg.p95BoundaryErrorMs)} | ${fmt(agg.maxBoundaryErrorMs)} | ${agg.meanWordIou !== null ? agg.meanWordIou.toFixed(3) : 'NOT_MEASURED'} | ${(agg.meanCoverageRatio * 100).toFixed(1)}% | ${agg.totalOmittedWordCount} / ${agg.totalInsertedWordCount} / ${agg.totalAmbiguousWordCount} | ${(agg.failureRate * 100).toFixed(1)}% | ${f(20)} / ${f(50)} / ${f(100)} / ${f(150)} |`,
      );
    }

    if (regression) {
      lines.push(
        ``,
        `## Regression Gate (${regression.strategyId})`,
        ``,
        `- **Verdict**: **${regression.passed ? 'PASS' : 'FAIL'}**`,
        `- **Baseline Run**: \`${regression.baselineRunId}\``,
        `- **Boundary MAE Delta**: ${regression.deltas.boundaryMaeDeltaMs ?? 'NOT_MEASURED'} ms`,
        `- **F1@50ms Delta**: ${regression.deltas.f1At50msDelta ?? 'NOT_MEASURED'}`,
        `- **Coverage Delta**: ${(regression.deltas.coverageDelta * 100).toFixed(2)}%`,
      );
      if (regression.violations.length > 0) {
        lines.push(`- **Violations**:`);
        for (const v of regression.violations) {
          lines.push(`  - ${v}`);
        }
      }
    }

    return lines.join('\n') + '\n';
  }

  public serializeWorkspace(): SerializedBenchmarkWorkspaceState {
    const samples: SerializedBenchmarkSample[] = this.listSamples().map((s) => ({
      sampleId: s.sampleId,
      title: s.title,
      category: s.category,
      speechStyle: s.speechStyle,
      language: s.language,
      speakerId: s.speakerId,
      sessionId: s.sessionId,
      speakerCount: s.speakerCount,
      sampleRateHz: s.sampleRateHz,
      channelsSource: s.channelsSource,
      bitDepth: s.bitDepth,
      formatLabel: s.formatLabel,
      durationSec: s.durationSec,
      audioSha256: s.audioSha256,
      samplesBase64: float32ToBase64(s.samples),
      transcriptText: s.transcriptText,
      transcriptSource: s.transcriptSource,
      licenseInfo: s.licenseInfo,
      split: s.split,
      modelProvenanceNote: s.modelProvenanceNote,
      createdAtIso: s.createdAtIso,
      updatedAtIso: s.updatedAtIso,
    }));

    return {
      schemaVersion: 2,
      savedAtIso: new Date().toISOString(),
      samples,
      annotations: Array.from(this.annotations.values()),
      snapshots: Array.from(this.snapshots.values()),
      runs: [...this.runs],
      datasetChangeLog: [...this.datasetChangeLog],
    };
  }

  public static fromSerializedState(state: SerializedBenchmarkWorkspaceState): HamtaBenchmarkSuite {
    const suite = new HamtaBenchmarkSuite();
    for (const s of state.samples ?? []) {
      const pcm = base64ToFloat32(s.samplesBase64);
      suite.samples.set(s.sampleId, {
        sampleId: s.sampleId,
        title: s.title,
        category: s.category,
        speechStyle: s.speechStyle ?? defaultSpeechStyleForCategory(s.category),
        language: s.language ?? 'fa',
        speakerId: s.speakerId ?? `spk_${s.sampleId}`,
        sessionId: s.sessionId ?? `sess_${s.sampleId}`,
        speakerCount: s.speakerCount ?? 1,
        sampleRateHz: s.sampleRateHz,
        channelsSource: s.channelsSource ?? 1,
        bitDepth: s.bitDepth ?? 32,
        formatLabel: s.formatLabel ?? 'PCM_F32',
        durationSec: s.durationSec,
        audioSha256: s.audioSha256,
        samples: pcm,
        transcriptText: s.transcriptText,
        transcriptSource: s.transcriptSource ?? 'HUMAN_TRANSCRIPTION',
        licenseInfo: s.licenseInfo ?? {
          licenseName: 'UNSPECIFIED_INTERNAL_EVAL',
          rightsVerified: false,
          evaluationAllowed: true,
          modificationAllowed: false,
        },
        split: s.split ?? 'UNASSIGNED',
        modelProvenanceNote: s.modelProvenanceNote,
        createdAtIso: s.createdAtIso,
        updatedAtIso: s.updatedAtIso ?? s.createdAtIso,
      });
    }
    for (const ann of state.annotations ?? []) {
      const sample = suite.samples.get(ann.sampleId);
      if (sample) {
        const { validationReport, auditReport } = suite.buildAnnotationAudit(sample, ann.words);
        suite.annotations.set(ann.sampleId, {
          ...ann,
          primaryAnnotatorId: ann.primaryAnnotatorId ?? ann.words[0]?.annotatorId ?? 'human_annotator',
          revisionNumber: ann.revisionNumber ?? 1,
          activeGoldVersion: ann.activeGoldVersion ?? (ann.reviewState === 'APPROVED_GOLD' ? 1 : null),
          goldHistory: ann.goldHistory ?? [],
          changeHistory: ann.changeHistory ?? [],
          validationReport: ann.validationReport ?? validationReport,
          auditReport: ann.auditReport ?? auditReport,
        });
      }
    }
    for (const snap of state.snapshots ?? []) {
      suite.snapshots.set(`${snap.datasetId}@${snap.version}`, snap);
    }
    for (const r of state.runs ?? []) {
      suite.runs.push(r);
    }
    for (const c of state.datasetChangeLog ?? []) {
      suite.datasetChangeLog.push(c);
    }
    return suite;
  }
}

/**
 * Builds deterministic non-gold synthetic calibration PCM samples for UI exploration
 * and engineering sanity checks. Strictly labeled `SYNTHETIC_FIXTURE` so it can NEVER
 * be approved as human Gold (`APPROVED_GOLD` is enforced off for non-human sources).
 */
export function buildDefaultBenchmarkCalibrationFixtures(
  suite: HamtaBenchmarkSuite,
): { readonly sampleIds: readonly string[]; readonly snapshot: BenchmarkDatasetSnapshot } {
  const sr = 16_000;

  const makeVoicedWavPcm = (wordSpans: readonly [number, number][], totalSec: number) => {
    const pcm = new Float32Array(Math.floor(totalSec * sr));
    for (const [sSec, eSec] of wordSpans) {
      const s = Math.max(0, Math.floor(sSec * sr));
      const e = Math.min(pcm.length, Math.floor(eSec * sr));
      for (let i = s; i < e; i++) {
        const env =
          Math.min(1, (i - s) / 160) * Math.min(1, (e - i) / 160);
        const t = i / sr;
        pcm[i] =
          env *
          (0.32 * Math.sin(2 * Math.PI * 165 * t) +
            0.14 * Math.sin(2 * Math.PI * 330 * t));
      }
    }
    return pcm;
  };

  // Fixture 1: Studio Persian ZWNJ & punctuation (non-gold synthetic calibration)
  const s1Pcm = makeVoicedWavPcm(
    [
      [0.2, 0.56],
      [0.64, 1.06],
      [1.14, 1.56],
      [1.64, 2.1],
    ],
    2.4,
  );
  const s1 = suite.registerPcmSample({
    sampleId: 'calib_fa_zwnj_01',
    title: 'Calibration: Persian ZWNJ Compound (Synthetic Non-Gold)',
    category: 'PERSIAN_COMPOUNDS_ZWNJ',
    speechStyle: 'CLEAN_READ',
    speakerId: 'spk_calib_01',
    sessionId: 'sess_calib_01',
    transcriptSource: 'INDEPENDENT_SCRIPT',
    licenseInfo: {
      licenseName: 'INTERNAL_SYNTHETIC_CALIBRATION',
      rightsVerified: true,
      evaluationAllowed: true,
      modificationAllowed: true,
    },
    samples: s1Pcm,
    sampleRateHz: sr,
    transcriptText: 'ما کتاب‌ها را می‌خوانیم.',
    language: 'fa',
  });
  suite.setSampleAnnotation({
    sampleId: s1.sampleId,
    source: 'SYNTHETIC_FIXTURE',
    annotatorId: 'calibration_seed',
    words: [
      { word: 'ما', startSec: 0.2, endSec: 0.56 },
      { word: 'کتاب‌ها', startSec: 0.64, endSec: 1.06 },
      { word: 'را', startSec: 1.14, endSec: 1.56 },
      { word: 'می‌خوانیم', startSec: 1.64, endSec: 2.1 },
    ],
  });

  // Fixture 2: Mixed Persian + English & numbers (non-gold calibration)
  const s2Pcm = makeVoicedWavPcm(
    [
      [0.15, 0.48],
      [0.56, 0.96],
      [1.04, 1.48],
      [1.56, 1.98],
    ],
    2.2,
  );
  const s2 = suite.registerPcmSample({
    sampleId: 'calib_fa_en_02',
    title: 'Calibration: Bilingual FA/EN Mix (Synthetic Non-Gold)',
    category: 'MIXED_PERSIAN_ENGLISH',
    speechStyle: 'MIXED_CODE_SWITCH',
    speakerId: 'spk_calib_02',
    sessionId: 'sess_calib_02',
    transcriptSource: 'INDEPENDENT_SCRIPT',
    licenseInfo: {
      licenseName: 'INTERNAL_SYNTHETIC_CALIBRATION',
      rightsVerified: true,
      evaluationAllowed: true,
      modificationAllowed: true,
    },
    samples: s2Pcm,
    sampleRateHz: sr,
    transcriptText: 'مدل Studio در نسخه ۱۴۰۵',
    language: 'fa-en',
  });
  suite.setSampleAnnotation({
    sampleId: s2.sampleId,
    source: 'SYNTHETIC_FIXTURE',
    annotatorId: 'calibration_seed',
    words: [
      { word: 'مدل', startSec: 0.15, endSec: 0.48 },
      { word: 'Studio', startSec: 0.56, endSec: 0.96 },
      { word: 'در', startSec: 1.04, endSec: 1.48 },
      { word: 'نسخه', startSec: 1.56, endSec: 1.98 },
    ],
  });

  const snapshot = suite.createDatasetSnapshot({
    datasetId: 'hamta_calibration_non_gold',
    name: 'HAMTA Calibration Fixtures (Non-Gold)',
    version: '1.0.0',
    description:
      'Deterministic synthetic acoustic calibration set. Excluded from Human Gold scoring by design.',
    sampleIds: [s1.sampleId, s2.sampleId],
  });

  return { sampleIds: [s1.sampleId, s2.sampleId], snapshot };
}
