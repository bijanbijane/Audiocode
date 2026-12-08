import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  GitCompare,
} from 'lucide-react';
import type {
  BenchmarkAnnotationReviewState,
  BenchmarkAudioSample,
  BenchmarkDatasetSnapshot,
  BenchmarkRunSummary,
  BenchmarkSampleAnnotationRecord,
  BenchmarkStrategyId,
  RegressionComparisonReport,
} from '../../hamta/HamtaBenchmarkSuite';

export interface HamtaBenchmarkModelInventorySummary {
  readonly ctcStatus: string;
  readonly ctcDetail: string;
  readonly transducerStatus: string;
  readonly transducerDetail: string;
}

export interface HamtaBenchmarkResultsPanelProps {
  readonly isFa: boolean;
  readonly samples: readonly BenchmarkAudioSample[];
  readonly getAnnotation: (sampleId: string) => BenchmarkSampleAnnotationRecord | undefined;
  readonly snapshot: BenchmarkDatasetSnapshot;
  readonly runs: readonly BenchmarkRunSummary[];
  readonly activeRun: BenchmarkRunSummary | null;
  readonly baselineRunId: string | null;
  readonly regressionStrategy: BenchmarkStrategyId;
  readonly regressionReport: RegressionComparisonReport | null;
  readonly modelInventory?: HamtaBenchmarkModelInventorySummary;
  readonly onSelectActiveRun: (runId: string) => void;
  readonly onSelectBaselineRun: (runId: string) => void;
  readonly onSelectRegressionStrategy: (s: BenchmarkStrategyId) => void;
  readonly onExportJson: (run: BenchmarkRunSummary) => void;
  readonly onExportCsv: (run: BenchmarkRunSummary) => void;
  readonly onExportMarkdown: (run: BenchmarkRunSummary) => void;
}

const ALL_STRATEGIES: readonly BenchmarkStrategyId[] = [
  'CTC_VITERBI',
  'TRANSDUCER_LATTICE',
  'VAD_SEGMENT_ANCHORED',
];

function fmtMs(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'NOT_MEASURED';
  return `${val.toFixed(digits)} ms`;
}

function fmtPct(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'NOT_MEASURED';
  return `${(val * 100).toFixed(1)}%`;
}

function reviewLabel(state: BenchmarkAnnotationReviewState | 'NO_ANNOTATION', isFa: boolean): string {
  switch (state) {
    case 'APPROVED_GOLD':
      return isFa ? 'تأییدشده Gold' : 'Approved Gold';
    case 'IN_REVIEW':
      return isFa ? 'در انتظار بازبینی' : 'In Review';
    case 'REJECTED':
      return isFa ? 'ردشده' : 'Rejected';
    case 'DRAFT':
      return isFa ? 'پیش‌نویس' : 'Draft';
    default:
      return isFa ? 'بدون برچسب' : 'No Annotation';
  }
}

function provenanceBadgeLabel(
  prov: 'ACOUSTIC_WORD_LEVEL' | 'SEGMENT_ANCHORED_OR_ESTIMATED' | 'UNALIGNED',
  isFa: boolean,
): string {
  switch (prov) {
    case 'ACOUSTIC_WORD_LEVEL':
      return isFa ? 'تراز آکوستیک واژه‌محور (REAL)' : 'ACOUSTIC_WORD_LEVEL';
    case 'SEGMENT_ANCHORED_OR_ESTIMATED':
      return isFa ? 'مرز قطعه/تخمینی (SEGMENT_ANCHORED)' : 'SEGMENT_ANCHORED_OR_ESTIMATED';
    default:
      return isFa ? 'بدون تراز (UNALIGNED)' : 'UNALIGNED';
  }
}

function availabilityLabel(
  av: 'RUNNABLE_BASELINE' | 'EXECUTED_WITH_EVIDENCE' | 'UNAVAILABLE_MISSING_WEIGHTS',
  isFa: boolean,
): string {
  switch (av) {
    case 'EXECUTED_WITH_EVIDENCE':
      return isFa ? 'اجرا با شواهد مدل' : 'EXECUTED_WITH_EVIDENCE';
    case 'RUNNABLE_BASELINE':
      return isFa ? 'Baseline قابل اجرا (بدون وزن مدل)' : 'RUNNABLE_BASELINE';
    default:
      return isFa ? 'فاقد وزن مدل (.onnx موجود نیست)' : 'UNAVAILABLE_MISSING_WEIGHTS';
  }
}

export const HamtaBenchmarkResultsPanel: React.FC<HamtaBenchmarkResultsPanelProps> = ({
  isFa,
  samples,
  getAnnotation,
  snapshot,
  runs,
  activeRun,
  baselineRunId,
  regressionStrategy,
  regressionReport,
  modelInventory,
  onSelectActiveRun,
  onSelectBaselineRun,
  onSelectRegressionStrategy,
  onExportJson,
  onExportCsv,
  onExportMarkdown,
}) => {
  const [expandedSampleKey, setExpandedSampleKey] = useState<string | null>(null);
  const [selectedStrategyTab, setSelectedStrategyTab] = useState<BenchmarkStrategyId>('VAD_SEGMENT_ANCHORED');

  // Compute Dataset Statistics, Annotation Progress & Review Status separating Real WAVs from Synthetic Fixtures
  const stats = React.useMemo(() => {
    let registeredWavCount = 0;
    let annotated = 0;
    let completeTranscripts = 0;
    let approvedGold = 0;
    let inReview = 0;
    let draft = 0;
    let rejected = 0;
    let noAnnotation = 0;
    let synthetic = 0;
    for (const s of samples) {
      const ann = getAnnotation(s.sampleId);
      const isSynth = ann?.source === 'SYNTHETIC_FIXTURE' || ann?.source === 'HAMTA_MODEL_OUTPUT';
      if (isSynth) {
        synthetic += 1;
        continue;
      }
      registeredWavCount += 1;
      if (!ann) {
        noAnnotation += 1;
        continue;
      }
      if (ann.words.length > 0) annotated += 1;
      if (ann.auditReport.readyForGoldApproval) completeTranscripts += 1;
      if (ann.reviewState === 'APPROVED_GOLD') approvedGold += 1;
      else if (ann.reviewState === 'IN_REVIEW') inReview += 1;
      else if (ann.reviewState === 'REJECTED') rejected += 1;
      else draft += 1;
    }
    const goldCoverage = registeredWavCount > 0 ? approvedGold / registeredWavCount : 0;
    const annotationProgress = registeredWavCount > 0 ? annotated / registeredWavCount : 0;
    return {
      totalSamples: samples.length,
      registeredWavCount,
      annotated,
      completeTranscripts,
      approvedGold,
      inReview,
      draft,
      rejected,
      noAnnotation,
      synthetic,
      goldCoverage,
      annotationProgress,
    };
  }, [samples, getAnnotation]);

  const effectiveSummaryStrategy: BenchmarkStrategyId =
    activeRun?.strategies.includes(selectedStrategyTab)
      ? selectedStrategyTab
      : activeRun?.strategies[0] ?? 'VAD_SEGMENT_ANCHORED';
  const activeStrategyAgg = activeRun?.strategySummaries[effectiveSummaryStrategy] ?? null;

  return (
    <div className="space-y-6" data-testid="hamta-benchmark-results-dashboard">
      {/* 1. Dataset Statistics, Gold Coverage, Annotation Progress & Review Status */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="p-4 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] space-y-1">
          <div className="text-[11px] text-[var(--avp-text-secondary)]">
            {isFa ? 'فایل‌های WAV ثبت‌شده (واقعی)' : 'Registered Real WAVs'}
          </div>
          <div className="text-xl font-bold font-mono tabular-nums" data-testid="kpi-registered-wavs">
            {stats.registeredWavCount} {isFa ? 'WAV' : 'WAVs'}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-[var(--avp-text-secondary)]">
            TRAIN:{snapshot.splitIntegrity.splitCounts.TRAIN} · VAL:
            {snapshot.splitIntegrity.splitCounts.VALIDATION} · TEST:
            {snapshot.splitIntegrity.splitCounts.TEST}
            {stats.synthetic > 0 ? ` · (+${stats.synthetic} synth)` : ''}
          </div>
        </div>

        <div className="p-4 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] space-y-1">
          <div className="text-[11px] text-[var(--avp-text-secondary)]">
            {isFa ? 'پوشش مرجع Gold انسانی' : 'Human Gold Coverage'}
          </div>
          <div className="text-xl font-bold font-mono tabular-nums" data-testid="kpi-approved-gold">
            {fmtPct(stats.goldCoverage)} ({stats.approvedGold}/{stats.registeredWavCount})
          </div>
          <div className="text-[11px] text-[var(--avp-text-secondary)] font-mono tabular-nums">
            DRAFT:{stats.draft} · IN_REVIEW:{stats.inReview} · REJECTED:{stats.rejected} · NO_ANN:{stats.noAnnotation}
          </div>
        </div>

        <div className="p-4 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] space-y-1">
          <div className="text-[11px] text-[var(--avp-text-secondary)]">
            {isFa ? 'پیشرفت برچسب‌گذاری و اجراها' : 'Annotation Progress & Runs'}
          </div>
          <div className="text-xl font-bold font-mono tabular-nums">
            {fmtPct(stats.annotationProgress)}
          </div>
          <div className="text-[11px] text-[var(--avp-text-secondary)]">
            {isFa
              ? `${stats.completeTranscripts} آماده بازبینی Gold · ${runs.length} اجرای بنچمارک`
              : `${stats.completeTranscripts} ready for Gold · ${runs.length} benchmark runs`}
          </div>
        </div>

        <div className="p-4 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] space-y-1">
          <div className="text-[11px] text-[var(--avp-text-secondary)]">
            {isFa ? 'وضعیت مدل‌های CTC / Transducer' : 'CTC / Transducer Model Status'}
          </div>
          <div className="text-xs font-mono tabular-nums pt-1 space-y-1" dir="ltr">
            <div>
              CTC:{' '}
              <span
                data-testid="kpi-ctc-status"
                className={
                  modelInventory?.ctcStatus.startsWith('NOT_AVAILABLE')
                    ? 'font-bold text-[var(--avp-warning-text)]'
                    : 'font-bold text-[var(--avp-success-text)]'
                }
              >
                {modelInventory?.ctcStatus ?? 'NOT_AVAILABLE'}
              </span>
            </div>
            <div className="text-[11px] text-[var(--avp-text-secondary)]">
              Transducer: {modelInventory?.transducerStatus ?? 'NOT_AVAILABLE'}
            </div>
            <div className="text-[11px] text-[var(--avp-text-secondary)]">
              APPROVED_GOLD: <span className="font-bold text-[var(--avp-success-text)]">{stats.approvedGold}</span> · BENCHMARK_RUNS: {runs.length}
            </div>
          </div>
        </div>
      </div>

      {/* 2. Benchmark Runs Selector & Export Strip */}
      <section className="border border-[var(--avp-border)] bg-[var(--avp-surface)] rounded-md overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--avp-border)] bg-[var(--avp-surface-shell)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-xs font-bold">
              {isFa ? 'نتایج اجرای بنچمارک و ماتریس دقت' : 'Benchmark Run Metrics & Strategy Comparison'}
            </h2>
            {runs.length > 0 && activeRun && (
              <select
                aria-label={isFa ? 'انتخاب اجرای بنچمارک' : 'Select benchmark run'}
                value={activeRun.runId}
                onChange={(e) => onSelectActiveRun(e.target.value)}
                dir="ltr"
                className="h-8 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] font-mono text-xs"
              >
                {[...runs].reverse().map((r) => (
                  <option key={r.runId} value={r.runId}>
                    {r.runId} ({r.datasetVersion} · {r.splitFilter})
                  </option>
                ))}
              </select>
            )}
          </div>

          {activeRun && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="btn-export-benchmark-json"
                onClick={() => onExportJson(activeRun)}
                className="h-8 px-3 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-hover)] text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>JSON</span>
              </button>
              <button
                type="button"
                data-testid="btn-export-benchmark-csv"
                onClick={() => onExportCsv(activeRun)}
                className="h-8 px-3 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-hover)] text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                data-testid="btn-export-benchmark-md"
                onClick={() => onExportMarkdown(activeRun)}
                className="h-8 px-3 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-hover)] text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Markdown</span>
              </button>
            </div>
          )}
        </div>

        {!activeRun ? (
          <div className="p-8 text-center text-xs text-[var(--avp-text-secondary)] space-y-2">
            <div className="font-mono font-semibold text-[var(--avp-text)]">NOT_MEASURED</div>
            <div>
              {isFa
                ? 'هنوز بنچمارکی اجرا نشده است. پس از تأیید Gold واقعی (APPROVED_GOLD)، از نوار بالا دکمه «اجرای بنچمارک» را بزنید.'
                : 'No benchmark run recorded yet. Approve at least one human Gold sample and click "Run Benchmark" to compute honest accuracy metrics.'}
            </div>
          </div>
        ) : (
          <div className="p-4 space-y-6">
            {/* Run Metadata Provenance Strip */}
            <div className="text-[11px] font-mono tabular-nums text-[var(--avp-text-secondary)] flex flex-wrap items-center gap-2 border-b border-[var(--avp-border)] pb-3" dir="ltr">
              <span>Engine v{activeRun.engineVersion}</span>
              <span aria-hidden="true">·</span>
              <span>Dataset {activeRun.datasetVersion}</span>
              <span aria-hidden="true">·</span>
              <span>Split: {activeRun.splitFilter}</span>
              <span aria-hidden="true">·</span>
              <span>Runtime: {activeRun.hardwareRuntime}</span>
              <span aria-hidden="true">·</span>
              <span>Duration: {activeRun.processingDurationMs.toFixed(1)} ms</span>
              <span aria-hidden="true">·</span>
              <span>Gold Status: {activeRun.goldCorpusStatus.status}</span>
              {activeRun.onlyApprovedGoldEnforced && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[var(--avp-success-text)] font-semibold">APPROVED_GOLD_ONLY</span>
                </>
              )}
              {activeRun.excludedSamplesSummary && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    Excluded(draft:{activeRun.excludedSamplesSummary.draft}, review:{activeRun.excludedSamplesSummary.inReview}, rejected:{activeRun.excludedSamplesSummary.rejected}, noAnn:{activeRun.excludedSamplesSummary.noAnnotation}, synth:{activeRun.excludedSamplesSummary.syntheticFixture})
                  </span>
                </>
              )}
            </div>

            {activeRun.sampleRuns.length === 0 && (
              <div
                data-testid="benchmark-not-measured-banner"
                className="p-4 rounded-md border border-[var(--avp-warning)]/40 bg-[var(--avp-warning-soft)]/30 text-xs space-y-1"
              >
                <div className="font-mono font-bold text-[var(--avp-warning-text)]">
                  NOT_MEASURED — 0 APPROVED_GOLD
                </div>
                <p className="text-[var(--avp-text-secondary)]">
                  {isFa
                    ? 'هیچ نمونه دارای وضعیت APPROVED_GOLD در این اجرا وجود نداشت. نمونه‌های Draft، In-Review، Rejected و Synthetic به صورت خودکار کنار گذاشته شدند تا دقت کاذب گزارش نشود.'
                    : 'Zero APPROVED_GOLD samples matched this run. Draft, In-Review, Rejected, and Synthetic samples were strictly excluded.'}
                </p>
              </div>
            )}

            {/* Strategy Aggregate Comparison Table */}
            <div className="overflow-x-auto border border-[var(--avp-border)] rounded-md">
              <table className="w-full text-xs">
                <thead className="bg-[var(--avp-surface-shell)] text-[var(--avp-text-secondary)] border-b border-[var(--avp-border)]">
                  <tr>
                    <th className="py-2 px-3 text-start font-semibold">{isFa ? 'استراتژی و اصالت زمان‌بندی' : 'Strategy & Provenance'}</th>
                    <th className="py-2 px-3 text-end font-semibold" dir="ltr">Samples / Gold</th>
                    <th className="py-2 px-3 text-end font-semibold" dir="ltr">Onset / Offset MAE</th>
                    <th className="py-2 px-3 text-end font-semibold" dir="ltr">Median / P90 / P95</th>
                    <th className="py-2 px-3 text-end font-semibold" dir="ltr">Max / StdDev</th>
                    <th className="py-2 px-3 text-end font-semibold" dir="ltr">Dur MAE / IoU</th>
                    <th className="py-2 px-3 text-end font-semibold" dir="ltr">Cov / Fail / Miss</th>
                    <th className="py-2 px-3 text-end font-semibold" dir="ltr">Omit / Ins / Mis / Amb</th>
                    <th className="py-2 px-3 text-end font-semibold" dir="ltr">F1@20 / 50 / 100 / 150ms</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--avp-border)] font-mono tabular-nums">
                  {activeRun.strategies.map((sId) => {
                    const agg = activeRun.strategySummaries[sId];
                    if (!agg) return null;
                    const f = (tol: number) =>
                      agg.measuredWordErrorSampleCount > 0
                        ? (agg.toleranceSummary.find((t) => t.toleranceMs === tol)?.meanF1 ?? 0).toFixed(2)
                        : 'NOT_MEASURED';
                    return (
                      <tr key={sId} className="hover:bg-[var(--avp-hover)]/40">
                        <td className="py-2 px-3 text-start space-y-0.5">
                          <button
                            type="button"
                            onClick={() => setSelectedStrategyTab(sId)}
                            className={`font-semibold underline-offset-2 cursor-pointer ${
                              effectiveSummaryStrategy === sId
                                ? 'underline text-[var(--avp-brand)]'
                                : 'text-[var(--avp-text)]'
                            }`}
                          >
                            {sId}
                          </button>
                          <div className="text-[10px] text-[var(--avp-text-secondary)]">
                            {availabilityLabel(agg.strategyAvailability, isFa)}
                          </div>
                          <div className="text-[10px] text-[var(--avp-text-secondary)]">
                            {provenanceBadgeLabel(agg.timingProvenanceClass, isFa)}
                          </div>
                        </td>
                        <td className="py-2 px-3 text-end" dir="ltr">
                          {agg.sampleCount} / {agg.goldSampleCount}
                        </td>
                        <td className="py-2 px-3 text-end" dir="ltr">
                          <div>{fmtMs(agg.meanOnsetMaeMs)} / {fmtMs(agg.meanOffsetMaeMs)}</div>
                          {(agg.meanSegmentOnsetErrorMs !== null || agg.meanSegmentOffsetErrorMs !== null) && (
                            <div className="text-[10px] text-[var(--avp-text-secondary)]">
                              Seg Anchor: {fmtMs(agg.meanSegmentOnsetErrorMs, 1)} / {fmtMs(agg.meanSegmentOffsetErrorMs, 1)}
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-3 text-end" dir="ltr">
                          {fmtMs(agg.medianBoundaryErrorMs, 1)} / {fmtMs(agg.p90BoundaryErrorMs, 1)} / {fmtMs(agg.p95BoundaryErrorMs, 1)}
                        </td>
                        <td className="py-2 px-3 text-end" dir="ltr">
                          {fmtMs(agg.maxBoundaryErrorMs, 1)} / {fmtMs(agg.stdDevBoundaryErrorMs, 1)}
                        </td>
                        <td className="py-2 px-3 text-end" dir="ltr">
                          {fmtMs(agg.meanDurationMaeMs, 1)} / {agg.meanWordIou !== null ? agg.meanWordIou.toFixed(3) : 'NOT_MEASURED'}
                        </td>
                        <td className="py-2 px-3 text-end" dir="ltr">
                          {fmtPct(agg.meanCoverageRatio)} / {fmtPct(agg.failureRate)} / {fmtPct(agg.meanMissingWordRate)}
                        </td>
                        <td className="py-2 px-3 text-end" dir="ltr">
                          {agg.totalOmittedWordCount} / {agg.totalInsertedWordCount} / {agg.totalMismatchedWordCount} / {agg.totalAmbiguousWordCount}
                        </td>
                        <td className="py-2 px-3 text-end" dir="ltr">
                          {f(20)} / {f(50)} / {f(100)} / {f(150)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Strategy Error Comparison Chart */}
            <div
              data-testid="strategy-error-comparison-chart"
              className="border border-[var(--avp-border)] rounded-md p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold">
                  {isFa ? 'نمودار مقایسه خطا و پوشش بین استراتژی‌ها' : 'Strategy Error & Coverage Comparison Chart'}
                </h3>
                <span className="text-[11px] font-mono text-[var(--avp-text-secondary)]" dir="ltr">
                  {isFa ? 'تفکیک واقعی ACOUSTIC_WORD_LEVEL از SEGMENT_ANCHORED و UNAVAILABLE' : 'ACOUSTIC_WORD_LEVEL vs SEGMENT_ANCHORED vs UNAVAILABLE'}
                </span>
              </div>
              <div className="space-y-3">
                {(() => {
                  const aggs = activeRun.strategies
                    .map((sId) => activeRun.strategySummaries[sId])
                    .filter((a): a is NonNullable<typeof a> => Boolean(a));
                  const maxMaeScale = Math.max(
                    250,
                    ...aggs.map((a) => a.meanBoundaryMaeMs ?? a.meanSegmentOnsetErrorMs ?? 0),
                  );
                  return aggs.map((agg) => {
                    const f1_50 = agg.toleranceSummary.find((t) => t.toleranceMs === 50)?.meanF1 ?? 0;
                    const primaryErrMs =
                      agg.meanBoundaryMaeMs ?? agg.meanSegmentOnsetErrorMs ?? null;
                    const errWidthPct =
                      primaryErrMs !== null
                        ? Math.min(100, Math.round((primaryErrMs / maxMaeScale) * 100))
                        : 0;
                    const covWidthPct = Math.min(100, Math.round(agg.meanCoverageRatio * 100));
                    const f1WidthPct =
                      agg.measuredWordErrorSampleCount > 0 ? Math.min(100, Math.round(f1_50 * 100)) : 0;
                    return (
                      <div
                        key={agg.strategyId}
                        className="p-3 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] space-y-2 text-[11px] font-mono tabular-nums"
                        dir="ltr"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold">{agg.strategyId}</span>
                          <span className="text-[var(--avp-text-secondary)]">
                            {agg.strategyAvailability} · {agg.timingProvenanceClass}
                          </span>
                        </div>
                        <div className="grid grid-cols-[150px_1fr_110px] items-center gap-2">
                          <span className="text-[var(--avp-text-secondary)]">
                            {agg.meanBoundaryMaeMs !== null
                              ? 'Word Boundary MAE'
                              : agg.meanSegmentOnsetErrorMs !== null
                                ? 'Seg Onset Err'
                                : 'Word Boundary MAE'}
                          </span>
                          <div className="h-2.5 rounded bg-[var(--avp-surface-shell)] overflow-hidden border border-[var(--avp-border)]">
                            <div
                              className="h-full bg-[var(--avp-warning)]"
                              style={{ width: `${errWidthPct}%` }}
                            />
                          </div>
                          <span className="text-end">{fmtMs(primaryErrMs, 1)}</span>
                        </div>
                        <div className="grid grid-cols-[150px_1fr_110px] items-center gap-2">
                          <span className="text-[var(--avp-text-secondary)]">Word Coverage</span>
                          <div className="h-2.5 rounded bg-[var(--avp-surface-shell)] overflow-hidden border border-[var(--avp-border)]">
                            <div
                              className="h-full bg-[var(--avp-brand-solid)]"
                              style={{ width: `${covWidthPct}%` }}
                            />
                          </div>
                          <span className="text-end">{fmtPct(agg.meanCoverageRatio)}</span>
                        </div>
                        <div className="grid grid-cols-[150px_1fr_110px] items-center gap-2">
                          <span className="text-[var(--avp-text-secondary)]">F1 @ ±50ms</span>
                          <div className="h-2.5 rounded bg-[var(--avp-surface-shell)] overflow-hidden border border-[var(--avp-border)]">
                            <div
                              className="h-full bg-[var(--avp-success)]"
                              style={{ width: `${f1WidthPct}%` }}
                            />
                          </div>
                          <span className="text-end">
                            {agg.measuredWordErrorSampleCount > 0 ? fmtPct(f1_50) : 'NOT_MEASURED'}
                          </span>
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            </div>

            {/* Boundary Error Distribution & 10-Category Failure Analysis */}
            {activeStrategyAgg && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Tolerance Precision/Recall/F1 + Boundary Histogram */}
                <div className="border border-[var(--avp-border)] rounded-md p-4 space-y-4">
                  <h3 className="text-xs font-bold">
                    {isFa
                      ? `توزیع خطای مرز و Precision/Recall/F1 (${effectiveSummaryStrategy})`
                      : `Boundary Error Distribution & P/R/F1 (${effectiveSummaryStrategy})`}
                  </h3>
                  <div className="space-y-2">
                    {(() => {
                      const maxBucket = Math.max(
                        1,
                        ...activeStrategyAgg.boundaryDistribution.map((b) => b.count),
                      );
                      return activeStrategyAgg.boundaryDistribution.map((b) => (
                        <div key={b.label} className="grid grid-cols-[72px_1fr_44px] items-center gap-2 text-xs font-mono tabular-nums" dir="ltr">
                          <span className="text-[var(--avp-text-secondary)]">{b.label}</span>
                          <div className="h-3 rounded bg-[var(--avp-surface-shell)] overflow-hidden border border-[var(--avp-border)]">
                            <div
                              className="h-full bg-[var(--avp-brand-solid)]"
                              style={{ width: `${Math.round((b.count / maxBucket) * 100)}%` }}
                            />
                          </div>
                          <span className="text-end">{b.count}</span>
                        </div>
                      ));
                    })()}
                  </div>

                  <div className="overflow-x-auto border border-[var(--avp-border)] rounded">
                    <table className="w-full text-[11px] font-mono tabular-nums" dir="ltr">
                      <thead className="bg-[var(--avp-surface-shell)] border-b border-[var(--avp-border)] text-[var(--avp-text-secondary)]">
                        <tr>
                          <th className="py-1.5 px-2 text-start">Tol</th>
                          <th className="py-1.5 px-2 text-end">Precision</th>
                          <th className="py-1.5 px-2 text-end">Recall</th>
                          <th className="py-1.5 px-2 text-end">F1</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--avp-border)]">
                        {activeStrategyAgg.toleranceSummary
                          .filter((t) => [20, 50, 100, 150].includes(t.toleranceMs))
                          .map((t) => (
                            <tr key={t.toleranceMs}>
                              <td className="py-1 px-2">±{t.toleranceMs} ms</td>
                              <td className="py-1 px-2 text-end">{t.meanPrecision.toFixed(3)}</td>
                              <td className="py-1 px-2 text-end">{t.meanRecall.toFixed(3)}</td>
                              <td className="py-1 px-2 text-end font-semibold">{t.meanF1.toFixed(3)}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* 10-Category Linguistic/Acoustic Breakdown */}
                <div className="border border-[var(--avp-border)] rounded-md p-4 space-y-3">
                  <h3 className="text-xs font-bold">
                    {isFa
                      ? `تحلیل خطا بر اساس ۱۰ دسته گفتاری و زبانی (${effectiveSummaryStrategy})`
                      : `10-Category Linguistic & Acoustic Breakdown (${effectiveSummaryStrategy})`}
                  </h3>
                  <div className="overflow-x-auto border border-[var(--avp-border)] rounded">
                    <table className="w-full text-[11px] font-mono tabular-nums">
                      <thead className="bg-[var(--avp-surface-shell)] border-b border-[var(--avp-border)] text-[var(--avp-text-secondary)]">
                        <tr>
                          <th className="py-1.5 px-2 text-start">{isFa ? 'دسته' : 'Category'}</th>
                          <th className="py-1.5 px-2 text-end" dir="ltr">Words</th>
                          <th className="py-1.5 px-2 text-end" dir="ltr">MAE</th>
                          <th className="py-1.5 px-2 text-end" dir="ltr">Max</th>
                          <th className="py-1.5 px-2 text-end" dir="ltr">IoU</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--avp-border)]">
                        {activeStrategyAgg.categoryBreakdown.map((cat) => (
                          <tr key={cat.category}>
                            <td className="py-1 px-2 font-semibold">{cat.category}</td>
                            <td className="py-1 px-2 text-end" dir="ltr">{cat.matchedWordCount}</td>
                            <td className="py-1 px-2 text-end" dir="ltr">{fmtMs(cat.meanBoundaryMaeMs, 1)}</td>
                            <td className="py-1 px-2 text-end" dir="ltr">{fmtMs(cat.maxBoundaryErrorMs, 1)}</td>
                            <td className="py-1 px-2 text-end" dir="ltr">
                              {cat.meanWordIou !== null ? cat.meanWordIou.toFixed(3) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* Regression Gate */}
            {runs.length > 0 && (
              <div className="p-3.5 rounded-md border border-[var(--avp-border)] bg-[var(--avp-bg)] flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <GitCompare className="w-4 h-4 text-[var(--avp-brand)]" aria-hidden="true" />
                  <span className="font-semibold">
                    {isFa ? 'تاریخچه و مقایسه رگرسیون:' : 'Regression History:'}
                  </span>
                  <select
                    aria-label={isFa ? 'اجرای مبنا' : 'Baseline run'}
                    value={baselineRunId ?? ''}
                    onChange={(e) => onSelectBaselineRun(e.target.value)}
                    dir="ltr"
                    className="h-8 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] font-mono text-xs"
                  >
                    {runs.map((r) => (
                      <option key={r.runId} value={r.runId}>
                        {r.runId}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={isFa ? 'استراتژی رگرسیون' : 'Regression strategy'}
                    value={regressionStrategy}
                    onChange={(e) => onSelectRegressionStrategy(e.target.value as BenchmarkStrategyId)}
                    dir="ltr"
                    className="h-8 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] font-mono text-xs"
                  >
                    {ALL_STRATEGIES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>

                {regressionReport ? (
                  <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums" dir="ltr">
                    <span
                      className={
                        regressionReport.passed
                          ? 'text-[var(--avp-success-text)] font-bold'
                          : 'text-[var(--avp-danger-text)] font-bold'
                      }
                    >
                      {regressionReport.passed ? 'REGRESSION PASS' : 'REGRESSION FAIL'}
                    </span>
                    <span>ΔMAE: {regressionReport.deltas.boundaryMaeDeltaMs ?? 'NOT_MEASURED'}ms</span>
                    <span>ΔF1@50: {regressionReport.deltas.f1At50msDelta ?? 'NOT_MEASURED'}</span>
                    <span>ΔCov: {(regressionReport.deltas.coverageDelta * 100).toFixed(1)}%</span>
                  </div>
                ) : (
                  <span className="text-[var(--avp-text-secondary)]">
                    {isFa
                      ? 'برای مقایسه دلتا، یک اجرای دیگر انجام دهید.'
                      : 'Execute another benchmark run to inspect regression deltas.'}
                  </span>
                )}
              </div>
            )}

            {/* Per-Sample Results (Never replaced by aggregate; expandable per-word & segment breakdown) */}
            <div className="overflow-x-auto border border-[var(--avp-border)] rounded-md">
              <table className="w-full text-xs">
                <thead className="bg-[var(--avp-surface-shell)] text-[var(--avp-text-secondary)] border-b border-[var(--avp-border)]">
                  <tr>
                    <th className="py-2 px-3 text-start font-semibold">{isFa ? 'نمونه و جزئیات' : 'Sample Details'}</th>
                    <th className="py-2 px-3 text-start font-semibold">{isFa ? 'استراتژی / مدل' : 'Strategy / Model'}</th>
                    <th className="py-2 px-3 text-start font-semibold">{isFa ? 'اصالت زمان‌بندی / وضعیت' : 'Provenance / Status'}</th>
                    <th className="py-2 px-3 text-end font-semibold" dir="ltr">MAE / P95</th>
                    <th className="py-2 px-3 text-start font-semibold">{isFa ? 'وضعیت Gold و خطاها' : 'Gold / Diagnostics'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--avp-border)]">
                  {activeRun.sampleRuns.map((sr, idx) => {
                    const rowKey = `${sr.sampleId}_${sr.strategyId}_${idx}`;
                    const isExpanded = expandedSampleKey === rowKey;
                    return (
                      <React.Fragment key={rowKey}>
                        <tr className="hover:bg-[var(--avp-hover)]/40">
                          <td className="py-2 px-3">
                            <button
                              type="button"
                              onClick={() => setExpandedSampleKey(isExpanded ? null : rowKey)}
                              className="inline-flex items-center gap-1.5 font-medium text-start cursor-pointer"
                            >
                              {isExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                              )}
                              <span>{sr.title}</span>
                            </button>
                            <div className="text-[11px] font-mono text-[var(--avp-text-secondary)] ps-5" dir="ltr">
                              {sr.split} · {sr.sampleRateHz}Hz · {sr.speechStyle}
                            </div>
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px]" dir="ltr">
                            <div className="font-semibold">{sr.strategyId}</div>
                            <div className="text-[var(--avp-text-secondary)]">
                              {sr.modelId} · {sr.latencyMs.toFixed(1)}ms
                            </div>
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px]" dir="ltr">
                            <div className="font-semibold">{sr.timingProvenanceClass}</div>
                            <div className="text-[var(--avp-text-secondary)]">
                              {sr.alignmentStatus} · {sr.backendMode}
                            </div>
                          </td>
                          <td className="py-2 px-3 text-end font-mono tabular-nums" dir="ltr">
                            <div>{fmtMs(sr.report.metrics.boundaryMaeMs, 1)}</div>
                            <div className="text-[11px] text-[var(--avp-text-secondary)]">
                              P95: {fmtMs(sr.report.metrics.boundaryP95AbsErrorMs, 1)}
                            </div>
                          </td>
                          <td className="py-2 px-3 text-[11px]">
                            <div className={sr.goldVerified ? 'text-[var(--avp-success-text)] font-semibold' : 'text-[var(--avp-text-secondary)]'}>
                              {reviewLabel(sr.reviewState, isFa)}
                              {sr.goldVersionUsed ? ` (v${sr.goldVersionUsed})` : ''}
                              {sr.reviewerId ? ` · ${sr.reviewerId}` : ''}
                            </div>
                            <div className="text-[var(--avp-text-secondary)] font-mono">
                              {sr.failureReason ?? sr.report.failureCategories.join(', ')}
                            </div>
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr className="bg-[var(--avp-bg)]">
                            <td colSpan={5} className="p-3 space-y-3">
                              <div className="text-[11px] font-mono text-[var(--avp-text-secondary)] flex flex-wrap gap-3" dir="ltr">
                                <span>Config: {sr.modelConfigSummary}</span>
                                <span>· {sr.timingProvenanceNotice}</span>
                              </div>

                              {sr.report.segmentAnchorEval && (
                                <div className="p-2.5 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] text-[11px] font-mono tabular-nums" dir="ltr">
                                  <strong>Segment Anchor Eval (Not Word MAE):</strong>{' '}
                                  VAD segments={sr.report.segmentAnchorEval.vadSegmentCount} ·{' '}
                                  Ref span=
                                  {sr.report.segmentAnchorEval.referenceSpanSec
                                    ? `${sr.report.segmentAnchorEval.referenceSpanSec.startSec.toFixed(3)}–${sr.report.segmentAnchorEval.referenceSpanSec.endSec.toFixed(3)}s`
                                    : 'N/A'}{' '}
                                  · First Onset Err={fmtMs(sr.report.segmentAnchorEval.firstSegmentOnsetErrorMs, 1)} ·{' '}
                                  Last Offset Err={fmtMs(sr.report.segmentAnchorEval.lastSegmentOffsetErrorMs, 1)} ·{' '}
                                  Span Coverage={fmtPct(sr.report.segmentAnchorEval.speechSpanCoverageRatio)}
                                </div>
                              )}

                              {(sr.report.omittedWords.length > 0 ||
                                sr.report.insertedWords.length > 0 ||
                                sr.report.mismatchedWords.length > 0 ||
                                sr.report.ambiguousWords.length > 0) && (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                                  {sr.report.omittedWords.length > 0 && (
                                    <div className="p-2 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)]">
                                      <div className="font-semibold">
                                        {isFa ? `واژه‌های جاافتاده (${sr.report.omittedWords.length}):` : `Omitted Words (${sr.report.omittedWords.length}):`}
                                      </div>
                                      <div className="text-[var(--avp-text-secondary)]">
                                        {sr.report.omittedWords.join('، ')}
                                      </div>
                                    </div>
                                  )}
                                  {sr.report.insertedWords.length > 0 && (
                                    <div className="p-2 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)]">
                                      <div className="font-semibold">
                                        {isFa ? `واژه‌های اضافه‌شده (${sr.report.insertedWords.length}):` : `Inserted Words (${sr.report.insertedWords.length}):`}
                                      </div>
                                      <div className="text-[var(--avp-text-secondary)]">
                                        {sr.report.insertedWords.join('، ')}
                                      </div>
                                    </div>
                                  )}
                                  {sr.report.mismatchedWords.length > 0 && (
                                    <div className="p-2 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)]">
                                      <div className="font-semibold">
                                        {isFa ? `واژه‌های ناهم‌خوان (${sr.report.mismatchedWords.length}):` : `Mismatched Words (${sr.report.mismatchedWords.length}):`}
                                      </div>
                                      <div className="text-[var(--avp-text-secondary)]">
                                        {sr.report.mismatchedWords
                                          .map((m) => `${m.expectedWord ?? '—'}≠${m.actualWord}(${m.reason})`)
                                          .join(' · ')}
                                      </div>
                                    </div>
                                  )}
                                  {sr.report.ambiguousWords.length > 0 && (
                                    <div className="p-2 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)]">
                                      <div className="font-semibold">
                                        {isFa ? `واژه‌های مبهم (${sr.report.ambiguousWords.length}):` : `Ambiguous Words (${sr.report.ambiguousWords.length}):`}
                                      </div>
                                      <div className="text-[var(--avp-text-secondary)]">
                                        {sr.report.ambiguousWords
                                          .map((a) => `${a.word}[${a.origin}${a.note ? `: ${a.note}` : ''}]`)
                                          .join(' · ')}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )}

                              {sr.report.matchedWordErrors.length === 0 ? (
                                <div className="text-xs text-[var(--avp-text-secondary)]">
                                  {isFa
                                    ? 'هیچ تطابق آکوستیک واژه‌ای برای محاسبه خطای میلی‌ثانیه موجود نیست (مدل واقعی CTC/Transducer روی این نمونه اجرا نشده یا تراز در سطح قطعه است).'
                                    : 'No word-level acoustic matches to compare (segment-anchored baseline or missing weights).'}
                                </div>
                              ) : (
                                <div className="overflow-x-auto border border-[var(--avp-border)] rounded">
                                  <table className="w-full text-[11px] font-mono tabular-nums">
                                    <thead className="bg-[var(--avp-surface-shell)] border-b border-[var(--avp-border)]">
                                      <tr>
                                        <th className="py-1 px-2 text-start">{isFa ? 'واژه' : 'Word'}</th>
                                        <th className="py-1 px-2 text-end" dir="ltr">Ref (s)</th>
                                        <th className="py-1 px-2 text-end" dir="ltr">Hyp (s)</th>
                                        <th className="py-1 px-2 text-end" dir="ltr">Onset Err</th>
                                        <th className="py-1 px-2 text-end" dir="ltr">Offset Err</th>
                                        <th className="py-1 px-2 text-end" dir="ltr">IoU</th>
                                        <th className="py-1 px-2 text-start" dir="ltr">Tags</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[var(--avp-border)]">
                                      {sr.report.matchedWordErrors.map((mw, mIdx) => (
                                        <tr key={mIdx}>
                                          <td className="py-1 px-2 font-sans font-medium">{mw.word}</td>
                                          <td className="py-1 px-2 text-end" dir="ltr">
                                            {mw.refStartSec.toFixed(3)}–{mw.refEndSec.toFixed(3)}
                                          </td>
                                          <td className="py-1 px-2 text-end" dir="ltr">
                                            {mw.hypStartSec.toFixed(3)}–{mw.hypEndSec.toFixed(3)}
                                          </td>
                                          <td className="py-1 px-2 text-end" dir="ltr">{mw.onsetErrorMs.toFixed(1)}ms</td>
                                          <td className="py-1 px-2 text-end" dir="ltr">{mw.offsetErrorMs.toFixed(1)}ms</td>
                                          <td className="py-1 px-2 text-end" dir="ltr">{mw.iou.toFixed(3)}</td>
                                          <td className="py-1 px-2 text-[var(--avp-text-secondary)]" dir="ltr">
                                            {mw.tags.join(', ')}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
