import React from 'react';
import { Loader2 } from 'lucide-react';
import type { ShahabBrowserPrepSnapshot } from '../lifecycle/ShahabBrowserModelBootstrap';
import { isShahabBrowserPrepRunnable } from '../lifecycle/ShahabBrowserModelBootstrap';

export interface ShahabBrowserPrepStatusStripProps {
  readonly snapshot: ShahabBrowserPrepSnapshot;
  readonly locale?: 'fa' | 'en';
  readonly onRetry?: () => void;
}

const TONE_BY_STATE: Record<
  ShahabBrowserPrepSnapshot['state'],
  'muted' | 'info' | 'ok' | 'warn' | 'danger'
> = {
  CHECKING: 'muted',
  NOT_INSTALLED: 'warn',
  DOWNLOADING: 'info',
  VERIFYING: 'info',
  READY: 'ok',
  DEGRADED: 'warn',
  FAILED: 'danger',
  STORAGE_UNAVAILABLE: 'danger',
  UNSUPPORTED_BROWSER: 'danger',
};

const TONE_CLASS = {
  muted: 'text-[var(--avp-text-muted)] border-[var(--avp-border)] bg-[var(--avp-surface-secondary)]/60',
  info: 'text-[var(--avp-accent-text)] border-[var(--avp-accent)]/25 bg-[var(--avp-accent-soft)]/40',
  ok: 'text-[var(--avp-success-text)] border-[var(--avp-success)]/25 bg-[var(--avp-success)]/10',
  warn: 'text-[var(--avp-warning-text)] border-[var(--avp-warning)]/30 bg-[var(--avp-warning)]/10',
  danger: 'text-[var(--avp-danger)] border-[var(--avp-danger)]/30 bg-[var(--avp-danger)]/10',
} as const;

export const ShahabBrowserPrepStatusStrip: React.FC<ShahabBrowserPrepStatusStripProps> = ({
  snapshot,
  locale = 'fa',
  onRetry,
}) => {
  const isFa = locale === 'fa';
  const tone = TONE_BY_STATE[snapshot.state];
  const busy =
    snapshot.state === 'CHECKING' ||
    snapshot.state === 'DOWNLOADING' ||
    snapshot.state === 'VERIFYING';
  const showRetry =
    Boolean(onRetry) &&
    (snapshot.state === 'FAILED' ||
      snapshot.state === 'NOT_INSTALLED' ||
      snapshot.state === 'STORAGE_UNAVAILABLE');
  const runnable = isShahabBrowserPrepRunnable(snapshot.state);

  // Ready with persist granted is intentionally quiet — avoid status noise.
  if (snapshot.state === 'READY' && snapshot.persistGranted !== false) {
    return (
      <div
        data-testid="shahab-browser-prep-strip"
        data-prep-state={snapshot.state}
        data-runnable={runnable ? 'true' : 'false'}
        className="sr-only"
      >
        {isFa ? snapshot.messageFa : snapshot.messageEn}
      </div>
    );
  }

  const progress =
    typeof snapshot.progressPct === 'number' && Number.isFinite(snapshot.progressPct)
      ? Math.max(0, Math.min(100, Math.round(snapshot.progressPct)))
      : null;

  const bytesLabel =
    snapshot.bytesReceived != null &&
    snapshot.bytesTotal != null &&
    snapshot.bytesTotal > 0 &&
    busy
      ? `${(snapshot.bytesReceived / (1024 * 1024)).toFixed(1)} / ${(snapshot.bytesTotal / (1024 * 1024)).toFixed(1)} MiB`
      : null;

  return (
    <div
      dir={isFa ? 'rtl' : 'ltr'}
      data-testid="shahab-browser-prep-strip"
      data-prep-state={snapshot.state}
      data-runnable={runnable ? 'true' : 'false'}
      role="status"
      aria-live="polite"
      className={`px-3 py-1.5 border-b text-[11px] flex flex-wrap items-center gap-x-3 gap-y-1 ${TONE_CLASS[tone]}`}
    >
      <span className="inline-flex items-center gap-1.5 min-w-0">
        {busy ? (
          <Loader2 className="w-3 h-3 animate-spin shrink-0" aria-hidden="true" />
        ) : null}
        <span className="font-medium shrink-0">
          {isFa ? 'آماده‌سازی مدل مرورگر (ONNX)' : 'Browser ONNX model prep'}
        </span>
        <span className="text-[var(--avp-border-strong)]" aria-hidden="true">
          ·
        </span>
        <span className="whitespace-normal break-words min-w-0">
          {isFa ? snapshot.messageFa : snapshot.messageEn}
        </span>
      </span>

      {progress != null && busy ? (
        <span data-testid="shahab-browser-prep-progress" className="avp-bidi-num tabular-nums shrink-0">
          {progress}٪
          {bytesLabel ? ` · ${bytesLabel}` : ''}
        </span>
      ) : null}

      {showRetry ? (
        <button
          type="button"
          data-testid="btn-shahab-browser-prep-retry"
          onClick={onRetry}
          className="ms-auto underline underline-offset-2 hover:opacity-80 cursor-pointer shrink-0"
        >
          {isFa ? 'تلاش دوباره' : 'Retry'}
        </button>
      ) : null}
    </div>
  );
};
