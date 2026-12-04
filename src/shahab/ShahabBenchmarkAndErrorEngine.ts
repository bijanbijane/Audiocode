/**
 * SHAHAB Benchmark & Error Engine (Track A Verbatim vs Track B Normalized WER/CER)
 */

import { normalizePersianTextDeterministic } from './ShahabContracts';

export interface DualTrackScoreMetric {
  readonly wer: number;
  readonly cer: number;
  readonly wordEdits: number;
  readonly referenceWords: number;
  readonly charEdits: number;
  readonly referenceChars: number;
}

export interface DualTrackSampleResult {
  readonly trackAVerbatim: DualTrackScoreMetric;
  readonly trackBNormalized: DualTrackScoreMetric;
}

export type DualTrackEvaluationMetrics = DualTrackSampleResult;

export interface ShahabDatasetManifest {
  readonly schemaVersion: string;
  readonly manifestId: string;
  readonly revision: string;
  readonly createdAtUtc: string;
  readonly immutableFrozenTest: boolean;
  readonly samples: readonly {
    readonly sampleId: string;
    readonly datasetId: string;
    readonly datasetRevision: string;
    readonly split: string;
    readonly originalSource: string;
    readonly license: string;
    readonly audioPath: string;
    readonly audioSha256: string;
    readonly durationSec: number;
    readonly sampleRateHz: number;
    readonly speakerId: string;
    readonly sessionId: string;
    readonly referenceTranscriptVerbatim: string;
    readonly transcriptProvenance: string;
    readonly annotationStatus: string;
    readonly speechCategories: readonly string[];
    readonly recordingConditions: string;
    readonly derivedFromSampleId?: string;
    readonly isDerivedVariant?: boolean;
  }[];
}

export interface ShahabDatasetLeakReport {
  readonly clean: boolean;
  readonly crossSplitTranscriptLeaks?: readonly string[];
  readonly crossSplitLineageLeaks?: readonly string[];
}

export interface ShahabBenchmarkRunArtifact {
  readonly executionId: string;
  readonly profile: unknown;
  readonly aggregateTrackA: DualTrackScoreMetric;
  readonly aggregateTrackB: DualTrackScoreMetric;
  readonly performance: {
    readonly totalLatencyMs: number;
    readonly totalAudioDurationSec: number;
    readonly realTimeFactor: number;
  };
  readonly perSampleOutputs: readonly {
    readonly sampleId: string;
    readonly rawHypothesis: string;
    readonly normalizedHypothesis: string;
    readonly latencyMs: number;
    readonly realTimeFactor: number;
    readonly trackA: DualTrackScoreMetric;
    readonly trackB: DualTrackScoreMetric;
  }[];
}

export function detectDatasetLeakage(manifest: ShahabDatasetManifest): ShahabDatasetLeakReport {
  const transcriptMap = new Map<string, Set<string>>();
  const crossSplitTranscriptLeaks: string[] = [];
  const crossSplitLineageLeaks: string[] = [];
  for (const sample of manifest.samples) {
    const key = sample.referenceTranscriptVerbatim.trim();
    const splits = transcriptMap.get(key) ?? new Set<string>();
    splits.add(sample.split);
    transcriptMap.set(key, splits);
  }
  for (const sample of manifest.samples) {
    const splits = transcriptMap.get(sample.referenceTranscriptVerbatim.trim());
    if (splits && splits.size > 1) {
      crossSplitTranscriptLeaks.push(sample.referenceTranscriptVerbatim);
    }
    if (sample.isDerivedVariant && sample.derivedFromSampleId) {
      const source = manifest.samples.find((candidate) => candidate.sampleId === sample.derivedFromSampleId);
      if (source && source.split !== sample.split) {
        crossSplitLineageLeaks.push(`${sample.derivedFromSampleId}->${sample.sampleId}`);
      }
    }
  }
  const uniqueTranscriptLeaks = [...new Set(crossSplitTranscriptLeaks)];
  const uniqueLineageLeaks = [...new Set(crossSplitLineageLeaks)];
  return {
    clean: uniqueTranscriptLeaks.length === 0 && uniqueLineageLeaks.length === 0,
    crossSplitTranscriptLeaks: uniqueTranscriptLeaks,
    crossSplitLineageLeaks: uniqueLineageLeaks,
  };
}

function levenshtein<T>(a: readonly T[], b: readonly T[]): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

function tokenizeWords(text: string): string[] {
  return text
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

function computeTrackMetrics(reference: string, hypothesis: string): DualTrackScoreMetric {
  const refWords = tokenizeWords(reference);
  const hypWords = tokenizeWords(hypothesis);
  const wordEdits = levenshtein(refWords, hypWords);
  const wer = refWords.length === 0 ? (hypWords.length === 0 ? 0 : 1) : wordEdits / refWords.length;

  const refChars = Array.from(reference.replace(/\s+/g, ' ').trim());
  const hypChars = Array.from(hypothesis.replace(/\s+/g, ' ').trim());
  const charEdits = levenshtein(refChars, hypChars);
  const cer = refChars.length === 0 ? (hypChars.length === 0 ? 0 : 1) : charEdits / refChars.length;

  return {
    wer: Number(wer.toFixed(6)),
    cer: Number(cer.toFixed(6)),
    wordEdits,
    referenceWords: refWords.length,
    charEdits,
    referenceChars: refChars.length,
  };
}

export function evaluateDualTrackSample(params: {
  readonly referenceVerbatim: string;
  readonly rawHypothesis: string;
  readonly normalizedHypothesis?: string;
}): DualTrackSampleResult {
  const refRaw = params.referenceVerbatim.trim();
  const hypRaw = params.rawHypothesis.trim();
  const refNorm = normalizePersianTextDeterministic(refRaw).normalized;
  const hypNorm = normalizePersianTextDeterministic(
    params.normalizedHypothesis?.trim() || hypRaw,
  ).normalized;

  return {
    trackAVerbatim: computeTrackMetrics(refRaw, hypRaw),
    trackBNormalized: computeTrackMetrics(refNorm, hypNorm),
  };
}

export class SHAHABBenchmarkRunner {
  public async runBenchmark(params: {
    readonly manifest: ShahabDatasetManifest;
    readonly profile: unknown;
    readonly transcribeSample: (sample: ShahabDatasetManifest['samples'][number]) => Promise<{
      readonly rawText: string;
      readonly normalizedText: string;
      readonly latencyMs: number;
    }>;
  }): Promise<{
    readonly passed: true;
    readonly sampleCount: number;
    readonly artifact: ShahabBenchmarkRunArtifact;
  }> {
    const report = detectDatasetLeakage(params.manifest);
    if (!report.clean) {
      throw new Error(
        `BENCHMARK_DATASET_LEAKAGE: ${JSON.stringify({
          crossSplitTranscriptLeaks: report.crossSplitTranscriptLeaks ?? [],
          crossSplitLineageLeaks: report.crossSplitLineageLeaks ?? [],
        })}`,
      );
    }
    if (params.manifest.samples.length === 0) {
      throw new Error('BENCHMARK_EMPTY_DATASET: At least one sample is required.');
    }

    const outputs: ShahabBenchmarkRunArtifact['perSampleOutputs'][number][] = [];
    for (const sample of params.manifest.samples) {
      if (!Number.isFinite(sample.durationSec) || sample.durationSec <= 0) {
        throw new Error(`BENCHMARK_INVALID_DURATION: ${sample.sampleId}`);
      }
      const result = await params.transcribeSample(sample);
      if (
        typeof result.rawText !== 'string' ||
        typeof result.normalizedText !== 'string' ||
        !Number.isFinite(result.latencyMs) ||
        result.latencyMs < 0
      ) {
        throw new Error(`BENCHMARK_INVALID_INFERENCE_RESULT: ${sample.sampleId}`);
      }
      const dualTrack = evaluateDualTrackSample({
        referenceVerbatim: sample.referenceTranscriptVerbatim,
        rawHypothesis: result.rawText,
        normalizedHypothesis: result.normalizedText,
      });
      outputs.push({
        sampleId: sample.sampleId,
        rawHypothesis: result.rawText,
        normalizedHypothesis: result.normalizedText,
        latencyMs: result.latencyMs,
        realTimeFactor: result.latencyMs / (sample.durationSec * 1000),
        trackA: dualTrack.trackAVerbatim,
        trackB: dualTrack.trackBNormalized,
      });
    }

    const aggregate = (track: 'trackA' | 'trackB'): DualTrackScoreMetric => {
      const totals = outputs.reduce(
        (sum, output) => ({
          wordEdits: sum.wordEdits + output[track].wordEdits,
          referenceWords: sum.referenceWords + output[track].referenceWords,
          charEdits: sum.charEdits + output[track].charEdits,
          referenceChars: sum.referenceChars + output[track].referenceChars,
        }),
        { wordEdits: 0, referenceWords: 0, charEdits: 0, referenceChars: 0 },
      );
      return {
        ...totals,
        wer: totals.referenceWords === 0
          ? (totals.wordEdits === 0 ? 0 : 1)
          : Number((totals.wordEdits / totals.referenceWords).toFixed(6)),
        cer: totals.referenceChars === 0
          ? (totals.charEdits === 0 ? 0 : 1)
          : Number((totals.charEdits / totals.referenceChars).toFixed(6)),
      };
    };
    const totalLatencyMs = outputs.reduce((sum, output) => sum + output.latencyMs, 0);
    const totalAudioDurationSec = params.manifest.samples.reduce(
      (sum, sample) => sum + sample.durationSec,
      0,
    );
    const artifact: ShahabBenchmarkRunArtifact = {
      executionId: `shahab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      profile: params.profile,
      aggregateTrackA: aggregate('trackA'),
      aggregateTrackB: aggregate('trackB'),
      performance: {
        totalLatencyMs,
        totalAudioDurationSec,
        realTimeFactor: totalLatencyMs / (totalAudioDurationSec * 1000),
      },
      perSampleOutputs: outputs,
    };
    return { passed: true, sampleCount: outputs.length, artifact };
  }
}

export class SHAHABErrorAnalyzer {
  public classify(error: unknown): { readonly code: string; readonly retryable: boolean } {
    const message = error instanceof Error ? error.message : String(error);
    return {
      code: message.includes('timeout') ? 'INFERENCE_TIMEOUT' : 'INFERENCE_ERROR',
      retryable: message.includes('timeout'),
    };
  }
}
