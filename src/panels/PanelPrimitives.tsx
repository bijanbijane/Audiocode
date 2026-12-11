import React from 'react';
import type { PanelFreshness } from './panelApiClient';

export function FreshnessBadge({
  freshness,
  sourceAsOf,
  isFa,
}: {
  freshness: PanelFreshness;
  sourceAsOf?: string;
  isFa: boolean;
}) {
  const label =
    freshness === 'FRESH'
      ? isFa
        ? 'به‌روز'
        : 'Fresh'
      : freshness === 'STALE'
        ? isFa
          ? 'کهنه'
          : 'Stale'
        : isFa
          ? 'ناموجود'
          : 'Unavailable';
  return (
    <span
      className="inline-flex items-center gap-2 rounded-full border border-[var(--avp-border)] px-3 py-1 text-xs text-[var(--avp-text-secondary)]"
      data-freshness={freshness}
    >
      <span>{label}</span>
      {sourceAsOf ? <time dateTime={sourceAsOf}>{new Date(sourceAsOf).toLocaleString()}</time> : null}
    </span>
  );
}

export function PanelStateBlock({
  state,
  isFa,
  message,
}: {
  state: 'loading' | 'empty' | 'error' | 'denied' | 'unauthenticated';
  isFa: boolean;
  message?: string;
}) {
  const defaults: Record<typeof state, { fa: string; en: string }> = {
    loading: { fa: 'در حال بارگذاری…', en: 'Loading…' },
    empty: { fa: 'داده‌ای برای نمایش نیست.', en: 'No data to display.' },
    error: { fa: 'بارگذاری ناموفق بود.', en: 'Failed to load.' },
    denied: { fa: 'دسترسی مجاز نیست.', en: 'Permission denied.' },
    unauthenticated: {
      fa: 'برای مشاهده این بخش وارد شوید. فضای پروژه‌های محلی بدون ورود قابل استفاده است.',
      en: 'Sign in to view this section. Local projects remain usable without sign-in.',
    },
  };
  return (
    <div
      role="status"
      className="rounded-xl border border-[var(--avp-border)] bg-[var(--avp-surface)] p-6 text-[var(--avp-text-secondary)]"
      data-panel-state={state}
    >
      {message ?? (isFa ? defaults[state].fa : defaults[state].en)}
    </div>
  );
}

export function JsonPreview({ value }: { value: unknown }) {
  return (
    <pre className="overflow-auto rounded-xl border border-[var(--avp-border)] bg-[var(--avp-bg)] p-4 text-xs leading-relaxed text-[var(--avp-text)]">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

export function PanelCard({
  title,
  children,
  actions,
}: {
  title: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-[var(--avp-border)] bg-[var(--avp-surface)] p-5 shadow-sm">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-[var(--avp-text)]">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}
