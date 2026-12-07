import React from 'react';
import { AlertTriangle, CheckCircle2, Info, ShieldAlert } from 'lucide-react';
import {
  HAMTA_PIPELINE_ARCHITECTURE,
  type AlignmentBackendMode,
  type AlignmentConfidenceTier,
  type AlignmentGranularity,
  type AlignmentResult,
} from '../../hamta/HamtaAlignmentEngine';

export interface AlignmentDiagnosticsPanelProps {
  readonly result: AlignmentResult | null;
  readonly locale?: 'fa' | 'en';
  readonly compact?: boolean;
  readonly onSeekSec?: (sec: number) => void;
}

function formatBackendLabel(mode: AlignmentBackendMode, isFa: boolean): string {
  switch (mode) {
    case 'CTC_VITERBI_LOGPROBS':
      return isFa ? 'مسیر دقیق واجی CTC Viterbi' : 'CTC Viterbi Log-Probs';
    case 'TRANSDUCER_TOKEN_EMISSION_LATTICE':
      return isFa ? 'شبکه صدور توکن مبدل (۴۰ms)' : 'Transducer Emission Lattice (40ms)';
    case 'ACOUSTIC_VAD_ANCHORED_SEGMENT':
      return isFa ? 'لنگرگذاری قطعه گفتار (VAD آکوستیک)' : 'Acoustic VAD Segment Anchoring';
    case 'TIMING_UNAVAILABLE_NO_ACOUSTIC_EVIDENCE':
      return isFa ? 'بدون شواهد زمانی آکوستیک' : 'No Acoustic Timing Evidence';
  }
}

function formatGranularityLabel(granularity: AlignmentGranularity, isFa: boolean): string {
  switch (granularity) {
    case 'WORD_LEVEL':
      return isFa ? 'سطح واژه (Word-Level)' : 'Word-Level';
    case 'TOKEN_LEVEL':
      return isFa ? 'سطح توکن (Token-Level)' : 'Token-Level';
    case 'PHRASE_LEVEL':
      return isFa ? 'سطح عبارت (Phrase-Level)' : 'Phrase-Level';
    case 'SEGMENT_LEVEL':
      return isFa ? 'سطح قطعه (Segment-Level)' : 'Segment-Level';
    case 'TIMING_UNAVAILABLE':
      return isFa ? 'زمان‌بندی ناموجود' : 'Timing Unavailable';
  }
}

function formatConfidenceTierLabel(tier: AlignmentConfidenceTier, isFa: boolean): string {
  switch (tier) {
    case 'HIGH_ACOUSTIC':
      return isFa ? 'اطمینان آکوستیک بالا' : 'High Acoustic Confidence';
    case 'MODERATE_ACOUSTIC':
      return isFa ? 'اطمینان متوسط / جزئی' : 'Moderate / Partial';
    case 'LOW_OR_DEGRADED':
      return isFa ? 'اطمینان پایین یا مسیر ناقص' : 'Low / Degraded Path';
    case 'SEGMENT_ONLY_UNVERIFIED':
      return isFa ? 'لنگر قطعه (بدون زمان واجی واژه)' : 'Segment-Only (Unverified Words)';
    case 'UNAVAILABLE':
      return isFa ? 'نامعتبر / غیرقابل اتکا' : 'Unavailable';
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
    return (
      <section
        data-testid="hamta-diagnostics-panel"
        aria-label={isFa ? 'گزارش موتور همتا (HAMTA)' : 'HAMTA Engine 2 Diagnostics'}
        className="rounded-lg border border-[var(--avp-border)] bg-[var(--avp-surface-secondary)]/70 p-2.5 text-[11px] space-y-1.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold text-[var(--avp-text)] flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 text-[var(--avp-accent)] shrink-0" aria-hidden="true" />
            <span>
              {isFa
                ? 'موتور دوم همتا (HAMTA) — هم‌ترازی واژگانی و هماهنگی صوت/متن'
                : 'Engine 2 — HAMTA Word Alignment & Sync'}
            </span>
          </div>
          <bdi
            dir="ltr"
            className="font-mono text-[10px] text-[var(--avp-text-muted)]"
          >
            {HAMTA_PIPELINE_ARCHITECTURE}
          </bdi>
        </div>
        <p className="text-[var(--avp-text-secondary)] leading-relaxed">
          {isFa
            ? 'همتا (HAMTA) جدا از موتور تشخیص گفتار شهاب (SHAHAB) عمل می‌کند و می‌تواند متن‌های خروجی شهاب یا متن ویرایش‌شده کاربر را دریافت کند. بدون مدل اختصاصی CTC، همتا بازه‌های گفتار را صادقانه در سطح قطعه لنگرگذاری می‌کند.'
            : 'HAMTA (Engine 2) runs decoupled from SHAHAB ASR and aligns SHAHAB transcripts or user-corrected scripts with honest confidence reporting.'}
        </p>
      </section>
    );
  }

  const confidenceTier = result.confidenceSummary?.confidenceTier ?? 'UNAVAILABLE';
  const uncertainWords = result.words.filter(
    (w) =>
      w.status === 'UNALIGNED' ||
      w.status === 'AMBIGUOUS' ||
      w.status === 'OUT_OF_AUDIO_RANGE' ||
      w.status === 'TRANSCRIPT_MISMATCH_SUSPECTED' ||
      w.status === 'PARTIALLY_ALIGNED' ||
      (result.backendMode === 'CTC_VITERBI_LOGPROBS' && w.status === 'TIMING_UNAVAILABLE'),
  );

  const isHealthyWordAligned =
    result.effectiveGranularity === 'WORD_LEVEL' &&
    !result.mismatchSuspected &&
    confidenceTier === 'HIGH_ACOUSTIC';

  const summaryText = isFa
    ? result.confidenceSummary?.summaryNoticeFa
    : result.confidenceSummary?.summaryNoticeEn;

  return (
    <section
      data-testid="hamta-diagnostics-panel"
      aria-label={isFa ? 'گزارش تشخیص همتا (HAMTA)' : 'HAMTA Alignment Diagnostics'}
      className="rounded-lg border border-[var(--avp-border)] bg-[var(--avp-surface-secondary)]/85 p-2.5 text-[11px] space-y-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--avp-border-subtle)] pb-1.5">
        <div className="font-semibold text-[var(--avp-text)] flex items-center gap-1.5">
          {result.mismatchSuspected || confidenceTier === 'UNAVAILABLE' ? (
            <ShieldAlert className="w-3.5 h-3.5 text-[var(--avp-danger)] shrink-0" aria-hidden="true" />
          ) : isHealthyWordAligned ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-[var(--avp-accent)] shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5 text-[var(--avp-warning)] shrink-0" aria-hidden="true" />
          )}
          <span>
            {isFa ? 'گزارش هم‌ترازی همتا (HAMTA)' : 'HAMTA Alignment Diagnostics'}
          </span>
        </div>
        <bdi dir="ltr" className="font-mono text-[10px] text-[var(--avp-text-muted)]">
          {HAMTA_PIPELINE_ARCHITECTURE}
        </bdi>
      </div>

      {summaryText && (
        <p
          data-testid="hamta-summary-notice"
          className="text-[var(--avp-text-secondary)] leading-relaxed"
        >
          {summaryText}
        </p>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
        <div className="rounded border border-[var(--avp-border-subtle)] bg-[var(--avp-surface)] px-2 py-1">
          <div className="text-[var(--avp-text-muted)]">
            {isFa ? 'مسیر هم‌ترازی' : 'Backend Mode'}
          </div>
          <div className="font-medium text-[var(--avp-text)] truncate">
            {formatBackendLabel(result.backendMode, isFa)}
          </div>
        </div>
        <div className="rounded border border-[var(--avp-border-subtle)] bg-[var(--avp-surface)] px-2 py-1">
          <div className="text-[var(--avp-text-muted)]">
            {isFa ? 'دقت ساختاری' : 'Granularity'}
          </div>
          <div className="font-medium text-[var(--avp-text)]">
            {formatGranularityLabel(result.effectiveGranularity, isFa)}
          </div>
        </div>
        <div className="rounded border border-[var(--avp-border-subtle)] bg-[var(--avp-surface)] px-2 py-1">
          <div className="text-[var(--avp-text-muted)]">
            {isFa ? 'سطح اطمینان' : 'Confidence Tier'}
          </div>
          <div className="font-medium text-[var(--avp-text)]">
            {formatConfidenceTierLabel(confidenceTier, isFa)}
          </div>
        </div>
        <div className="rounded border border-[var(--avp-border-subtle)] bg-[var(--avp-surface)] px-2 py-1 tabular-nums">
          <div className="text-[var(--avp-text-muted)]">
            {isFa ? 'پوشش واژه / قطعه' : 'Word / Seg Coverage'}
          </div>
          <div className="font-medium text-[var(--avp-text)]">
            <bdi dir="ltr">
              {result.coverage.alignedWordCount}/{result.coverage.alignableWordCount}w ·{' '}
              {result.coverage.alignedSegmentCount}/{result.coverage.totalSegmentCount}s
            </bdi>
          </div>
        </div>
      </div>

      {result.mismatchSuspected && result.mismatchReasons.length > 0 && (
        <div
          data-testid="hamta-mismatch-alert"
          role="alert"
          className="rounded border border-[var(--avp-danger)]/40 bg-[var(--avp-danger-soft)]/70 px-2.5 py-1.5 text-[11px] text-[var(--avp-text)] space-y-0.5"
        >
          <div className="font-semibold">
            {isFa ? 'عدم تطابق صوت و متن تشخیص داده شد:' : 'Transcript / Audio Mismatch Detected:'}
          </div>
          {result.mismatchReasons.map((reason, idx) => (
            <div key={idx} className="text-[10px] text-[var(--avp-text-secondary)]">
              • {reason}
            </div>
          ))}
        </div>
      )}

      {result.strategyDecision?.downgradedFrom && (
        <div
          data-testid="hamta-strategy-downgrade"
          className="rounded border border-[var(--avp-warning)]/35 bg-[var(--avp-warning-soft)]/50 px-2.5 py-1 text-[10px] text-[var(--avp-text-secondary)]"
        >
          {isFa
            ? `تنزل مسیر از ${formatBackendLabel(result.strategyDecision.downgradedFrom, true)}: ${result.strategyDecision.selectionReasons[0] ?? 'شواهد آکوستیک ناکافی'}`
            : `Downgraded from ${formatBackendLabel(result.strategyDecision.downgradedFrom, false)}: ${result.strategyDecision.selectionReasons[0] ?? 'Insufficient acoustic evidence'}`}
        </div>
      )}

      {!compact && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[var(--avp-text-muted)] tabular-nums">
          <span>
            {isFa
              ? `ترکیب نیم‌فاصله: ${result.preparedText.zwnjCompoundCount}`
              : `ZWNJ Compounds: ${result.preparedText.zwnjCompoundCount}`}
          </span>
          <span>
            {isFa
              ? `اعداد نیازمند بسط گفتاری: ${result.preparedText.numericRiskCount}`
              : `Numeric Tokens: ${result.preparedText.numericRiskCount}`}
          </span>
          <span>
            {isFa
              ? `واژگان نامطمئن/ناهم‌تراز: ${uncertainWords.length}`
              : `Uncertain/Unaligned: ${uncertainWords.length}`}
          </span>
          {Array.isArray(result.pauses) && result.pauses.length > 0 && (
            <span>
              {isFa
                ? `مکث/سکوت بین واژگان: ${result.pauses.length}`
                : `Pause Spans: ${result.pauses.length}`}
            </span>
          )}
          {result.segments.length > 0 && result.segments[0].acousticRange && onSeekSec && (
            <button
              type="button"
              data-testid="btn-hamta-seek-first-segment"
              onClick={() => onSeekSec(result.segments[0].acousticRange!.startSec)}
              className="text-[var(--avp-accent-text)] underline cursor-pointer ms-auto"
            >
              {isFa ? 'پرش به ابتدای گفتار همتا' : 'Seek to Anchored Speech'}
            </button>
          )}
        </div>
      )}
    </section>
  );
};
