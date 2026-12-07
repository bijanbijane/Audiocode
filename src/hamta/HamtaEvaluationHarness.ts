/**
 * @file src/hamta/HamtaEvaluationHarness.ts
 * @description Canonical FA-Bench Dual-Track Alignment Evaluation & Praat TextGrid Validator for HAMTA.
 *
 * Mirrors `benchmarks/phase02/fa_bench_eval.py` and `datasets/phase02/ANNOTATION-WORKFLOW.md`
 * in pure isomorphic TypeScript so Node CLI runners and Studio verification can measure
 * Onset/Offset MAE, Median/P90/P95 Boundary Drift, and Tolerance F1 (20/25/50/100/150 ms)
 * without ever substituting machine drafts for human-verified gold annotations.
 */

import { type AlignmentResult } from './HamtaAlignmentEngine.ts';

export const PREDEFINED_FA_TOLERANCES_MS = [20, 25, 50, 100, 150] as const;

export type EvaluationProvenanceSource =
  | 'HUMAN_VERIFIED_GOLD'
  | 'SYNTHETIC_CONTROLLED_FIXTURE'
  | 'INTER_SYSTEM_COMPARISON_ONLY';

export type FaBenchTrackMode = 'TRACK_A_REFERENCE' | 'TRACK_B_ASR_HYPOTHESIS';

export interface EvalWordInterval {
  readonly word: string;
  readonly startSec: number;
  readonly endSec: number;
}

export interface ParsedTextGridTier {
  readonly name: string;
  readonly xmin: number;
  readonly xmax: number;
  readonly intervals: readonly {
    readonly xmin: number;
    readonly xmax: number;
    readonly text: string;
  }[];
}

export interface ParsedTextGrid {
  readonly xmin: number;
  readonly xmax: number;
  readonly tiers: readonly ParsedTextGridTier[];
  readonly wordIntervals: readonly EvalWordInterval[];
  readonly isUnverifiedMachineDraft: boolean;
  readonly schemaErrors: readonly string[];
}

export interface ToleranceMetrics {
  readonly toleranceMs: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
  readonly matchedBoundaries: number;
}

export interface UtteranceFaBenchReport {
  readonly clipId: string;
  readonly track: FaBenchTrackMode;
  readonly provenance: EvaluationProvenanceSource;
  readonly refWordCount: number;
  readonly hypWordCount: number;
  readonly matchedWordCount: number;
  readonly substitutions: number;
  readonly deletions: number;
  readonly insertions: number;
  readonly unalignedHypWordCount: number;
  readonly overlapCount: number;
  readonly nonMonotonicCount: number;
  readonly invalidIntervalCount: number;
  readonly onsetMaeMs: number | null;
  readonly offsetMaeMs: number | null;
  readonly boundaryMaeMs: number | null;
  readonly boundaryMedianAbsErrorMs: number | null;
  readonly boundaryP90AbsErrorMs: number | null;
  readonly boundaryP95AbsErrorMs: number | null;
  readonly meanWordIoU: number | null;
  readonly toleranceMetrics: readonly ToleranceMetrics[];
}

export interface CorpusFaBenchSummary {
  readonly schemaVersion: '1.0.0';
  readonly generatedAtUtc: string;
  readonly track: FaBenchTrackMode;
  readonly provenance: EvaluationProvenanceSource;
  readonly humanGoldClipCount: number;
  readonly evaluatedClipCount: number;
  readonly goldBenchmarkStatus: 'MEASURED' | 'NOT_MEASURED';
  readonly blockReason: string | null;
  readonly totalRefWords: number;
  readonly totalHypWords: number;
  readonly totalMatchedWords: number;
  readonly coverageRatio: number;
  readonly onsetMaeMs: number | null;
  readonly offsetMaeMs: number | null;
  readonly boundaryMaeMs: number | null;
  readonly boundaryMedianAbsErrorMs: number | null;
  readonly boundaryP90AbsErrorMs: number | null;
  readonly boundaryP95AbsErrorMs: number | null;
  readonly meanWordIoU: number | null;
  readonly toleranceMetrics: readonly ToleranceMetrics[];
  readonly gateCheck50msMedianAnd150msP95: boolean;
  readonly utterances: readonly UtteranceFaBenchReport[];
}

const NW_MATCH = 2;
const NW_MISMATCH = -1;
const NW_GAP = -1;
const TOL_GUARD_SEC = 1e-9;

export function normalizePersianWordLabelForEval(token: string): string {
  if (!token) return '';
  let s = token.normalize('NFKC').trim().toLowerCase();
  s = s
    .replace(/\u064a/g, '\u06cc')
    .replace(/\u0649/g, '\u06cc')
    .replace(/\u0643/g, '\u06a9')
    .replace(/\u0629/g, '\u0647')
    .replace(/\u0622/g, '\u0627')
    .replace(/\u0623/g, '\u0627')
    .replace(/\u0625/g, '\u0627')
    .replace(/\u0624/g, '\u0648')
    .replace(/\u0626/g, '\u06cc')
    .replace(/\u0640/g, '')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/\u200c/g, '')
    .replace(/[^\p{L}\p{N}_]+/gu, '');
  return s;
}

function nwAlignLabels(
  refLabels: readonly string[],
  hypLabels: readonly string[],
): [number | null, number | null][] {
  const n = refLabels.length;
  const m = hypLabels.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 1; i <= n; i++) dp[i][0] = i * NW_GAP;
  for (let j = 1; j <= m; j++) dp[0][j] = j * NW_GAP;

  for (let i = 1; i <= n; i++) {
    const ri = refLabels[i - 1];
    for (let j = 1; j <= m; j++) {
      const subScore = ri === hypLabels[j - 1] ? NW_MATCH : NW_MISMATCH;
      dp[i][j] = Math.max(
        dp[i - 1][j - 1] + subScore,
        dp[i - 1][j] + NW_GAP,
        dp[i][j - 1] + NW_GAP,
      );
    }
  }

  const pairs: [number | null, number | null][] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0) {
      const subScore = refLabels[i - 1] === hypLabels[j - 1] ? NW_MATCH : NW_MISMATCH;
      if (dp[i][j] === dp[i - 1][j - 1] + subScore) {
        pairs.push([i - 1, j - 1]);
        i -= 1;
        j -= 1;
        continue;
      }
    }
    if (i > 0 && dp[i][j] === dp[i - 1][j] + NW_GAP) {
      pairs.push([i - 1, null]);
      i -= 1;
      continue;
    }
    pairs.push([null, j - 1]);
    j -= 1;
  }
  pairs.reverse();
  return pairs;
}

function computePercentile(values: readonly number[], pct: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const k = (sorted.length - 1) * (pct / 100);
  const f = Math.floor(k);
  const c = Math.ceil(k);
  if (f === c) return sorted[f];
  return sorted[f] + (sorted[c] - sorted[f]) * (k - f);
}

function computeMean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function deduplicateBoundaries(
  words: readonly EvalWordInterval[],
): { readonly timeSec: number; readonly leftWordIdx: number | null; readonly rightWordIdx: number | null }[] {
  const map = new Map<number, [number | null, number | null]>();
  words.forEach((w, idx) => {
    const kStart = Math.round(w.startSec * 1_000_000) / 1_000_000;
    const kEnd = Math.round(w.endSec * 1_000_000) / 1_000_000;
    const startEntry = map.get(kStart) ?? [null, null];
    startEntry[1] = idx;
    map.set(kStart, startEntry);
    const endEntry = map.get(kEnd) ?? [null, null];
    endEntry[0] = idx;
    map.set(kEnd, endEntry);
  });
  return Array.from(map.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([timeSec, lr]) => ({ timeSec, leftWordIdx: lr[0], rightWordIdx: lr[1] }));
}

function unescapePraatQuotes(raw: string): string {
  return raw.replace(/""/g, '"');
}

/**
 * Parses standard Praat `ooTextFile` `.TextGrid` files (both 6-tier gold schema
 * and studio 1-to-3 tier outputs), validating tier monotonicity and machine-draft markers.
 */
export function parsePraatTextGrid(
  textGridContent: string,
  expectedDurationSec?: number,
): ParsedTextGrid {
  const schemaErrors: string[] = [];
  const lines = textGridContent.split(/\r?\n/);

  let xmin = 0;
  let xmax = 0;
  const tiers: ParsedTextGridTier[] = [];

  let currentTier: {
    name: string;
    xmin: number;
    xmax: number;
    intervals: { xmin: number; xmax: number; text: string }[];
  } | null = null;
  let pendingInterval: { xmin?: number; xmax?: number } | null = null;
  let inHeader = true;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('item [') && line.endsWith(']:') && !line.startsWith('item []:')) {
      inHeader = false;
      if (currentTier) tiers.push(currentTier);
      currentTier = { name: '', xmin: 0, xmax: 0, intervals: [] };
      pendingInterval = null;
      continue;
    }

    if (line.startsWith('intervals [')) {
      pendingInterval = {};
      continue;
    }

    const numMatch = /^(xmin|xmax)\s*=\s*([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)$/.exec(line);
    if (numMatch) {
      const val = Number.parseFloat(numMatch[2]);
      if (inHeader) {
        if (numMatch[1] === 'xmin') xmin = val;
        else xmax = val;
      } else if (pendingInterval) {
        if (numMatch[1] === 'xmin') pendingInterval.xmin = val;
        else pendingInterval.xmax = val;
      } else if (currentTier) {
        if (numMatch[1] === 'xmin') currentTier.xmin = val;
        else currentTier.xmax = val;
      }
      continue;
    }

    const strMatch = /^(name|text)\s*=\s*"((?:[^"]|"")*)"$/.exec(line);
    if (strMatch && currentTier) {
      const unesc = unescapePraatQuotes(strMatch[2]);
      if (strMatch[1] === 'name') {
        currentTier.name = unesc;
      } else if (pendingInterval) {
        currentTier.intervals.push({
          xmin: pendingInterval.xmin ?? 0,
          xmax: pendingInterval.xmax ?? 0,
          text: unesc,
        });
        pendingInterval = null;
      }
    }
  }
  if (currentTier) tiers.push(currentTier);

  if (tiers.length === 0) {
    schemaErrors.push('TEXTGRID_NO_TIERS_FOUND');
  }
  if (!Number.isFinite(xmax) || xmax <= xmin) {
    schemaErrors.push('TEXTGRID_INVALID_GLOBAL_BOUNDS');
  }
  if (
    typeof expectedDurationSec === 'number' &&
    Number.isFinite(expectedDurationSec) &&
    Math.abs(xmax - expectedDurationSec) > 0.08
  ) {
    schemaErrors.push(`TEXTGRID_DURATION_MISMATCH:${xmax}:${expectedDurationSec}`);
  }

  let isUnverifiedMachineDraft = false;
  const wordIntervals: EvalWordInterval[] = [];

  for (const tier of tiers) {
    let prevEnd = -Infinity;
    for (const iv of tier.intervals) {
      if (!Number.isFinite(iv.xmin) || !Number.isFinite(iv.xmax) || iv.xmax < iv.xmin) {
        schemaErrors.push(`TEXTGRID_INVALID_INTERVAL:${tier.name}`);
      } else if (iv.xmin < prevEnd - 1e-4) {
        schemaErrors.push(`TEXTGRID_INTRATIER_OVERLAP:${tier.name}`);
      }
      prevEnd = iv.xmax;

      if (tier.name === 'annotation_uncertainty' && iv.text.includes('UNVERIFIED_MACHINE_DRAFT')) {
        isUnverifiedMachineDraft = true;
      }
      if ((tier.name === 'words' || tier.name.startsWith('words_')) && iv.text.trim()) {
        wordIntervals.push({
          word: iv.text.trim(),
          startSec: iv.xmin,
          endSec: iv.xmax,
        });
      }
    }
  }

  wordIntervals.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);

  return {
    xmin,
    xmax,
    tiers,
    wordIntervals,
    isUnverifiedMachineDraft,
    schemaErrors,
  };
}

/**
 * Extracts timed hypothesis words from a HAMTA `AlignmentResult`.
 */
export function extractEvalIntervalsFromHamtaResult(
  result: AlignmentResult,
): {
  readonly timedWords: EvalWordInterval[];
  readonly unalignedCount: number;
} {
  const timedWords: EvalWordInterval[] = [];
  let unalignedCount = 0;

  for (const w of result.words) {
    if (
      w.acousticRange !== null &&
      (w.granularity === 'WORD_LEVEL' || w.granularity === 'TOKEN_LEVEL') &&
      w.acousticRange.endSec > w.acousticRange.startSec
    ) {
      timedWords.push({
        word: w.originalSurface,
        startSec: w.acousticRange.startSec,
        endSec: w.acousticRange.endSec,
      });
    } else {
      unalignedCount += 1;
    }
  }
  return { timedWords, unalignedCount };
}

/**
 * Evaluates a single utterance under FA-Bench Track A or Track B.
 */
export function evaluateUtteranceFaBench(params: {
  readonly clipId: string;
  readonly refWords: readonly EvalWordInterval[];
  readonly hypWords: readonly EvalWordInterval[];
  readonly unalignedHypWordCount?: number;
  readonly audioDurationSec: number;
  readonly track: FaBenchTrackMode;
  readonly provenance: EvaluationProvenanceSource;
  readonly tolerancesMs?: readonly number[];
}): UtteranceFaBenchReport {
  const tolerances = params.tolerancesMs ?? PREDEFINED_FA_TOLERANCES_MS;

  let invalidIntervalCount = 0;
  let overlapCount = 0;
  let nonMonotonicCount = 0;
  let prevStart = -Infinity;
  let prevEnd = -Infinity;

  for (const w of params.hypWords) {
    if (
      !Number.isFinite(w.startSec) ||
      !Number.isFinite(w.endSec) ||
      w.startSec < -1e-6 ||
      w.endSec <= w.startSec ||
      w.endSec > params.audioDurationSec + 0.05
    ) {
      invalidIntervalCount += 1;
    }
    if (Number.isFinite(prevStart) && w.startSec < prevStart - 1e-6) {
      nonMonotonicCount += 1;
    }
    if (Number.isFinite(prevEnd) && w.startSec < prevEnd - 1e-4) {
      overlapCount += 1;
    }
    prevStart = w.startSec;
    prevEnd = w.endSec;
  }

  const refNorm = params.refWords.map((w) => normalizePersianWordLabelForEval(w.word));
  const hypNorm = params.hypWords.map((w) => normalizePersianWordLabelForEval(w.word));
  const pairs = nwAlignLabels(refNorm, hypNorm);

  const matchedMap = new Map<number, number>();
  const revMatchedMap = new Map<number, number>();
  let substitutions = 0;
  let deletions = 0;
  let insertions = 0;

  for (const [gi, hj] of pairs) {
    if (gi !== null && hj !== null) {
      if (refNorm[gi] && refNorm[gi] === hypNorm[hj]) {
        matchedMap.set(gi, hj);
        revMatchedMap.set(hj, gi);
      } else {
        substitutions += 1;
      }
    } else if (gi !== null) {
      deletions += 1;
    } else if (hj !== null) {
      insertions += 1;
    }
  }

  const startErrorsMs: number[] = [];
  const endErrorsMs: number[] = [];
  const ious: number[] = [];

  for (const [gi, hj] of matchedMap.entries()) {
    const rw = params.refWords[gi];
    const hw = params.hypWords[hj];
    startErrorsMs.push(Math.abs(hw.startSec - rw.startSec) * 1000);
    endErrorsMs.push(Math.abs(hw.endSec - rw.endSec) * 1000);
    const inter = Math.max(0, Math.min(rw.endSec, hw.endSec) - Math.max(rw.startSec, hw.startSec));
    const union = Math.max(rw.endSec, hw.endSec) - Math.min(rw.startSec, hw.startSec);
    ious.push(union > 0 ? inter / union : 0);
  }

  const allBoundaryErrorsMs = [...startErrorsMs, ...endErrorsMs];

  // Deduplicated interior boundary precision / recall / F1
  const refBounds = deduplicateBoundaries(params.refWords);
  const hypBounds = deduplicateBoundaries(params.hypWords);
  const toleranceMetrics: ToleranceMetrics[] = tolerances.map((tolMs) => {
    const tolSec = tolMs / 1000 + TOL_GUARD_SEC;
    let matchedBounds = 0;
    const usedHyp = new Set<number>();

    refBounds.forEach((rb) => {
      for (let hbIdx = 0; hbIdx < hypBounds.length; hbIdx++) {
        if (usedHyp.has(hbIdx)) continue;
        const hb = hypBounds[hbIdx];
        if (Math.abs(rb.timeSec - hb.timeSec) > tolSec) continue;
        const leftMatch =
          rb.leftWordIdx !== null &&
          hb.leftWordIdx !== null &&
          matchedMap.get(rb.leftWordIdx) === hb.leftWordIdx;
        const rightMatch =
          rb.rightWordIdx !== null &&
          hb.rightWordIdx !== null &&
          matchedMap.get(rb.rightWordIdx) === hb.rightWordIdx;
        if (leftMatch || rightMatch) {
          usedHyp.add(hbIdx);
          matchedBounds += 1;
          break;
        }
      }
    });

    const precision = hypBounds.length > 0 ? matchedBounds / hypBounds.length : 0;
    const recall = refBounds.length > 0 ? matchedBounds / refBounds.length : 0;
    const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
    return {
      toleranceMs: tolMs,
      precision: Number(precision.toFixed(4)),
      recall: Number(recall.toFixed(4)),
      f1: Number(f1.toFixed(4)),
      matchedBoundaries: matchedBounds,
    };
  });

  const round2 = (v: number | null): number | null => (v === null ? null : Number(v.toFixed(2)));

  return {
    clipId: params.clipId,
    track: params.track,
    provenance: params.provenance,
    refWordCount: params.refWords.length,
    hypWordCount: params.hypWords.length,
    matchedWordCount: matchedMap.size,
    substitutions,
    deletions,
    insertions,
    unalignedHypWordCount: params.unalignedHypWordCount ?? 0,
    overlapCount,
    nonMonotonicCount,
    invalidIntervalCount,
    onsetMaeMs: round2(computeMean(startErrorsMs)),
    offsetMaeMs: round2(computeMean(endErrorsMs)),
    boundaryMaeMs: round2(computeMean(allBoundaryErrorsMs)),
    boundaryMedianAbsErrorMs: round2(computePercentile(allBoundaryErrorsMs, 50)),
    boundaryP90AbsErrorMs: round2(computePercentile(allBoundaryErrorsMs, 90)),
    boundaryP95AbsErrorMs: round2(computePercentile(allBoundaryErrorsMs, 95)),
    meanWordIoU: computeMean(ious) === null ? null : Number(computeMean(ious)!.toFixed(4)),
    toleranceMetrics,
  };
}

export interface CorpusClipEvaluationInput {
  readonly clipId: string;
  readonly refWords: readonly EvalWordInterval[];
  readonly hypWords: readonly EvalWordInterval[];
  readonly unalignedHypWordCount?: number;
  readonly audioDurationSec: number;
  readonly annotatorId?: string;
  readonly isUnverifiedMachineDraft?: boolean;
}

/**
 * Aggregates FA-Bench evaluation across a corpus while refusing to report
 * `HUMAN_VERIFIED_GOLD` as `MEASURED` unless verified human annotations are supplied.
 */
export function evaluateCorpusFaBench(params: {
  readonly clips: readonly CorpusClipEvaluationInput[];
  readonly track: FaBenchTrackMode;
  readonly provenance: EvaluationProvenanceSource;
  readonly tolerancesMs?: readonly number[];
}): CorpusFaBenchSummary {
  const tolerances = params.tolerancesMs ?? PREDEFINED_FA_TOLERANCES_MS;

  if (params.provenance === 'HUMAN_VERIFIED_GOLD') {
    const validGoldClips = params.clips.filter(
      (c) => Boolean(c.annotatorId?.trim()) && !c.isUnverifiedMachineDraft,
    );
    if (validGoldClips.length === 0) {
      return {
        schemaVersion: '1.0.0',
        generatedAtUtc: new Date().toISOString(),
        track: params.track,
        provenance: params.provenance,
        humanGoldClipCount: 0,
        evaluatedClipCount: 0,
        goldBenchmarkStatus: 'NOT_MEASURED',
        blockReason: 'PERSIAN_WORD_ALIGNMENT_GOLD_MISSING_OR_UNVERIFIED',
        totalRefWords: 0,
        totalHypWords: 0,
        totalMatchedWords: 0,
        coverageRatio: 0,
        onsetMaeMs: null,
        offsetMaeMs: null,
        boundaryMaeMs: null,
        boundaryMedianAbsErrorMs: null,
        boundaryP90AbsErrorMs: null,
        boundaryP95AbsErrorMs: null,
        meanWordIoU: null,
        toleranceMetrics: [],
        gateCheck50msMedianAnd150msP95: false,
        utterances: [],
      };
    }
  }

  const utterances = params.clips.map((c) =>
    evaluateUtteranceFaBench({
      clipId: c.clipId,
      refWords: c.refWords,
      hypWords: c.hypWords,
      unalignedHypWordCount: c.unalignedHypWordCount,
      audioDurationSec: c.audioDurationSec,
      track: params.track,
      provenance: params.provenance,
      tolerancesMs: tolerances,
    }),
  );

  const totalRefWords = utterances.reduce((a, u) => a + u.refWordCount, 0);
  const totalHypWords = utterances.reduce((a, u) => a + u.hypWordCount, 0);
  const totalMatchedWords = utterances.reduce((a, u) => a + u.matchedWordCount, 0);
  const coverageRatio =
    totalRefWords > 0 ? Number((totalMatchedWords / totalRefWords).toFixed(4)) : 0;

  const onsetVals = utterances.map((u) => u.onsetMaeMs).filter((v): v is number => v !== null);
  const offsetVals = utterances.map((u) => u.offsetMaeMs).filter((v): v is number => v !== null);
  const boundVals = utterances.map((u) => u.boundaryMaeMs).filter((v): v is number => v !== null);
  const medVals = utterances
    .map((u) => u.boundaryMedianAbsErrorMs)
    .filter((v): v is number => v !== null);
  const p90Vals = utterances
    .map((u) => u.boundaryP90AbsErrorMs)
    .filter((v): v is number => v !== null);
  const p95Vals = utterances
    .map((u) => u.boundaryP95AbsErrorMs)
    .filter((v): v is number => v !== null);
  const iouVals = utterances.map((u) => u.meanWordIoU).filter((v): v is number => v !== null);

  const tolAgg: ToleranceMetrics[] = tolerances.map((tolMs, idx) => {
    const slice = utterances.map((u) => u.toleranceMetrics[idx]).filter(Boolean);
    const p = computeMean(slice.map((s) => s.precision)) ?? 0;
    const r = computeMean(slice.map((s) => s.recall)) ?? 0;
    const f1 = p + r > 0 ? (2 * p * r) / (p + r) : 0;
    return {
      toleranceMs: tolMs,
      precision: Number(p.toFixed(4)),
      recall: Number(r.toFixed(4)),
      f1: Number(f1.toFixed(4)),
      matchedBoundaries: slice.reduce((acc, s) => acc + s.matchedBoundaries, 0),
    };
  });

  const round2 = (v: number | null): number | null => (v === null ? null : Number(v.toFixed(2)));
  const aggMedian = round2(computeMean(medVals));
  const aggP95 = round2(computeMean(p95Vals));
  const gatePassed =
    aggMedian !== null && aggP95 !== null && aggMedian <= 50 && aggP95 <= 150 && coverageRatio >= 0.8;

  return {
    schemaVersion: '1.0.0',
    generatedAtUtc: new Date().toISOString(),
    track: params.track,
    provenance: params.provenance,
    humanGoldClipCount: params.provenance === 'HUMAN_VERIFIED_GOLD' ? utterances.length : 0,
    evaluatedClipCount: utterances.length,
    goldBenchmarkStatus: params.provenance === 'HUMAN_VERIFIED_GOLD' ? 'MEASURED' : 'NOT_MEASURED',
    blockReason:
      params.provenance === 'HUMAN_VERIFIED_GOLD'
        ? null
        : 'NO_HUMAN_VERIFIED_GOLD_CORPUS_SUPPLIED',
    totalRefWords,
    totalHypWords,
    totalMatchedWords,
    coverageRatio,
    onsetMaeMs: round2(computeMean(onsetVals)),
    offsetMaeMs: round2(computeMean(offsetVals)),
    boundaryMaeMs: round2(computeMean(boundVals)),
    boundaryMedianAbsErrorMs: aggMedian,
    boundaryP90AbsErrorMs: round2(computeMean(p90Vals)),
    boundaryP95AbsErrorMs: aggP95,
    meanWordIoU: computeMean(iouVals) === null ? null : Number(computeMean(iouVals)!.toFixed(4)),
    toleranceMetrics: tolAgg,
    gateCheck50msMedianAnd150msP95: gatePassed,
    utterances,
  };
}
