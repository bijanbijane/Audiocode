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
}): DualTrackSampleResult {
  const refRaw = params.referenceVerbatim.trim();
  const hypRaw = params.rawHypothesis.trim();
  const refNorm = normalizePersianTextDeterministic(refRaw).normalized;
  const hypNorm = normalizePersianTextDeterministic(hypRaw).normalized;

  return {
    trackAVerbatim: computeTrackMetrics(refRaw, hypRaw),
    trackBNormalized: computeTrackMetrics(refNorm, hypNorm),
  };
}

export class SHAHABBenchmarkRunner {
  constructor(public readonly benchmarkDir: string) {}

  public async runBenchmark(params: {
    readonly manifest: ShahabDatasetManifest;
    readonly profile: unknown;
  }): Promise<{ readonly passed: boolean; readonly sampleCount: number }> {
    const report = detectDatasetLeakage(params.manifest);
    return { passed: report.clean, sampleCount: params.manifest.samples.length };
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
