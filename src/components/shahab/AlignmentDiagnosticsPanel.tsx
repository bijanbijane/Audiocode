import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Info,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { AlignmentResult, AlignmentWordStatus } from '../../hamta/HamtaAlignmentEngine';

export interface AlignmentDiagnosticsPanelProps {
  readonly result?: AlignmentResult | null;
  readonly locale?: 'fa' | 'en';
  readonly compact?: boolean;
  readonly onSeekSec?: (sec: number) => void;
}

function formatBackendLabel(mode: AlignmentResult['backendMode'], isFa: boolean): string {
  switch (mode) {
    case 'CTC_VITERBI_LOGPROBS':
      return isFa ? 'CTC Viterbi (دقت فریم واجی)' : 'CTC Viterbi (Frame-Level)';
    case 'TRANSDUCER_TOKEN_EMISSION_LATTICE':
      return isFa ? 'RNN-T Transducer (سطح توکن)' : 'Transducer Lattice (Token-Level)';
    case 'ACOUSTIC_VAD_ANCHORED_SEGMENT':
      return isFa ? 'لنگرگذاری VAD (سطح قطعه)' : 'Acoustic VAD (Segment-Only)';
    case 'TIMING_UNAVAILABLE_NO_ACOUSTIC_EVIDENCE':
      return isFa ? 'بدون شواهد آکوستیک گفتار' : 'No Acoustic Speech Evidence';
  }
}

function formatGranularityLabel(
  granularity: AlignmentResult['effectiveGranularity'],
  isFa: boolean,
): string {
  switch (granularity) {
    case 'WORD_LEVEL':
      return isFa ? 'واژگانی (Word-Level)' : 'Word-Level';
    case 'TOKEN_LEVEL':
      return isFa ? 'توکن انتشار (Token-Level)' : 'Token-Level (Emission Delay)';
    case 'SEGMENT_LEVEL':
      return isFa ? 'سطح قطعه (Segment-Only)' : 'Segment-Only';
    case 'TIMING_UNAVAILABLE':
      return isFa ? 'زمان‌بندی ناموجود' : 'Timing Unavailable';
  }
}

function formatOverallStatusLabel(status: AlignmentWordStatus, isFa: boolean): string {
  switch (status) {
    case 'ALIGNED':
      return isFa ? 'هم‌تراز کامل' : 'Aligned';
    case 'PARTIALLY_ALIGNED':
      return isFa ? 'هم‌ترازی جزئی' : 'Partially Aligned';
    case 'TRANSCRIPT_MISMATCH_SUSPECTED':
      return isFa ? 'احتمال عدم تطابق صوت و متن' : 'Transcript Mismatch Suspected';
    case 'ALIGNMENT_FAILED':
      return isFa ? 'خطا در هم‌ترازی' : 'Alignment Failed';
    default:
      return isFa ? 'ناهمتراز' : status;
  }
}

export const AlignmentDiagnosticsPanel: React.FC<AlignmentDiagnosticsPanelProps> = ({
  result,
  locale = 'fa',
  compact = false,
  onSeekSec,
}) => {
  const isFa = locale === 'fa';

  if (!result) {
    if (compact) return null;
    return (
      <div
        data-testid="hamta-diagnostics-empty"
        dir={isFa ? 'rtl' : 'ltr'}
        className="rounded-lg border border-[var(--avp-border-subtle)] bg-[var(--avp-bg)] px-2.5 py-2 text-[11px] text-[var(--avp-text-secondary)] flex items-center gap-2"
      >
        <Info className="w-3.5 h-3.5 text-[var(--avp-text-muted)] shrink-0" aria-hidden="true" />
        <span>
          {isFa
            ? 'آماده اجرای هم‌ترازی همتا (HAMTA) — بدون مدل CTC خارجی، تنها قطعات گفتار VAD بدون جعل زمان واژه لنگرگذاری می‌شوند.'
            : 'HAMTA ready — without external CTC evidence, only acoustic VAD segments are anchored without fabricating word timings.'}
        </span>
      </div>
    );
  }

  const isHealthyWord = result.effectiveGranularity === 'WORD_LEVEL' && !result.mismatchSuspected;
  const isError = result.mismatchSuspected || result.effectiveGranularity === 'TIMING_UNAVAILABLE';
  const toneBorder = isError
    ? 'border-[var(--avp-danger)]/40 bg-[var(--avp-danger-soft)]/50'
    : isHealthyWord
      ? 'border-[var(--avp-success)]/40 bg-[var(--avp-success-soft)]/45'
      : 'border-[var(--avp-warning)]/40 bg-[var(--avp-warning-soft)]/45';

  const wordPct = Math.round(result.coverage.wordCoverageRatio * 100);
  const segPct = Math.round(result.coverage.segmentCoverageRatio * 100);
  const unalignedOrAmbiguous = result.words.filter((w) => w.status !== 'ALIGNED');
  const firstSeekTargetSec =
    result.segments.find((s) => s.acousticRange !== null)?.acousticRange?.startSec ?? null;

  return (
    <section
      data-testid="hamta-alignment-diagnostics-panel"
      dir={isFa ? 'rtl' : 'ltr'}
      aria-label={isFa ? 'گزارش عیب‌یابی هم‌ترازی همتا' : 'HAMTA Alignment Diagnostics'}
      className={`rounded-lg border ${toneBorder} p-2.5 space-y-2 text-[11px] text-[var(--avp-text)]`}
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold">
          {isError ? (
            <ShieldAlert className="w-3.5 h-3.5 text-[var(--avp-danger)] shrink-0" aria-hidden="true" />
          ) : isHealthyWord ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-[var(--avp-success)] shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5 text-[var(--avp-warning)] shrink-0" aria-hidden="true" />
          )}
          <span>{formatOverallStatusLabel(result.overallStatus, isFa)}</span>
          <span className="text-[var(--avp-text-muted)] font-normal">·</span>
          <span className="text-[var(--avp-text-secondary)] font-normal">
            {formatBackendLabel(result.backendMode, isFa)}
          </span>
        </div>

        <div className="flex items-center gap-2 font-mono tabular-nums text-[10px] text-[var(--avp-text-secondary)]">
          <span>
            {result.invariantCheck.passed ? (
              <span className="inline-flex items-center gap-1 text-[var(--avp-success-text)]">
                <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                {isFa ? 'اصول ساختاری معتبر' : 'Invariants OK'}
              </span>
            ) : (
              <span className="text-[var(--avp-danger-text)]">
                {isFa ? 'نقض ساختار' : 'Invariant Violation'}
              </span>
            )}
          </span>
          <bdi dir="ltr">{result.latencyMs.toFixed(1)}ms</bdi>
        </div>
      </div>

      {/* Metrics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 border-t border-[var(--avp-border-subtle)]">
        <div>
          <div className="text-[10px] text-[var(--avp-text-muted)]">
            {isFa ? 'دقت سطح خروجی' : 'Granularity'}
          </div>
          <div className="font-medium">{formatGranularityLabel(result.effectiveGranularity, isFa)}</div>
        </div>
        <div>
          <div className="text-[10px] text-[var(--avp-text-muted)]">
            {isFa ? 'پوشش واژه' : 'Word Coverage'}
          </div>
          <div className="font-mono tabular-nums">
            <bdi dir="ltr">
              {result.coverage.alignedWordCount}/{result.coverage.totalWordCount} ({wordPct}%)
            </bdi>
          </div>
        </div>
        <div>
          <div className="text-[10px] text-[var(--avp-text-muted)]">
            {isFa ? 'قطعات گفتار VAD' : 'Speech Segments'}
          </div>
          <div className="font-mono tabular-nums">
            <bdi dir="ltr">
              {result.coverage.alignedSegmentCount}/{result.coverage.totalSegmentCount} ({segPct}%)
            </bdi>
          </div>
        </div>
        <div>
          <div className="text-[10px] text-[var(--avp-text-muted)]">
            {isFa ? 'مدل / کش' : 'Model / Cache'}
          </div>
          <div className="font-mono tabular-nums truncate" title={`${result.modelId} (${result.modelRevision})`}>
            <bdi dir="ltr">
              {result.modelId} · {result.cacheHit ? 'HIT' : 'FRESH'}
            </bdi>
          </div>
        </div>
      </div>

      {/* Honest Calibration & Notice */}
      <div className="text-[11px] text-[var(--avp-text-secondary)] leading-relaxed flex flex-wrap items-center justify-between gap-2">
        <span>
          {isFa ? result.confidenceSummary.summaryNoticeFa : result.confidenceSummary.summaryNoticeEn}
        </span>
        {onSeekSec && firstSeekTargetSec !== null && (
          <button
            type="button"
            data-testid="btn-hamta-seek-first-segment"
            onClick={() => onSeekSec(firstSeekTargetSec)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-surface-hover)] text-[10px] font-mono tabular-nums cursor-pointer"
          >
            <Clock className="w-3 h-3" aria-hidden="true" />
            <bdi dir="ltr">{firstSeekTargetSec.toFixed(2)}s</bdi>
          </button>
        )}
      </div>

      {!compact && (
        <>
          {/* Mismatch Reasons */}
          {result.mismatchReasons.length > 0 && (
            <ul className="list-disc list-inside text-[var(--avp-danger-text)] space-y-0.5 pt-1 border-t border-[var(--avp-border-subtle)]">
              {result.mismatchReasons.map((reason, idx) => (
                <li key={idx}>{reason}</li>
              ))}
            </ul>
          )}

          {/* Unaligned / Ambiguous Word Summary */}
          {unalignedOrAmbiguous.length > 0 && (
            <div className="pt-1 border-t border-[var(--avp-border-subtle)] space-y-1">
              <div className="text-[10px] text-[var(--avp-text-muted)]">
                {isFa
                  ? `واژگان نیازمند بررسی یا فاقد زمان‌بندی واژگانی (${unalignedOrAmbiguous.length}):`
                  : `Unaligned / Ambiguous tokens (${unalignedOrAmbiguous.length}):`}
              </div>
              <div className="flex flex-wrap gap-1.5 text-[10px]">
                {unalignedOrAmbiguous.slice(0, 12).map((w) => (
                  <span
                    key={w.wordId}
                    className="px-1.5 py-0.5 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] text-[var(--avp-text-secondary)]"
                    title={w.timingReliabilityReason}
                  >
                    {w.originalSurface} ({w.status})
                  </span>
                ))}
                {unalignedOrAmbiguous.length > 12 && (
                  <span className="text-[var(--avp-text-muted)]">
                    +{unalignedOrAmbiguous.length - 12} {isFa ? 'مورد دیگر' : 'more'}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Raw Score Disclaimer */}
          {result.confidenceSummary.meanRawScore !== null && (
            <div className="text-[10px] font-mono text-[var(--avp-text-muted)] pt-1 border-t border-[var(--avp-border-subtle)]">
              <bdi dir="ltr">
                meanRawScore={result.confidenceSummary.meanRawScore} ·{' '}
                {result.confidenceSummary.rawScoreCalibrationState} · noFabricatedSplits=
                {String(result.invariantCheck.noFabricatedUniformWordSplitVerified)}
              </bdi>
            </div>
          )}
        </>
      )}
    </section>
  );
};
