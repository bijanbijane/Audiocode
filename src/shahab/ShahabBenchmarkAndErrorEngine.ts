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
