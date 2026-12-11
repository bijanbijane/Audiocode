import React, { useEffect, useState } from 'react';
import { PlatformApiClient, PlatformApiHttpError } from '../../platform/PlatformApiClient';
import { sendAnalyticsEvents } from '../../analytics/AnalyticsBeacon';

type TrafficSummary = {
  readonly from: string;
  readonly to: string;
  readonly totals: { readonly events: number; readonly uniqueActors: number };
  readonly byEvent: ReadonlyArray<{ readonly eventName: string; readonly count: number }>;
  readonly bySurface: ReadonlyArray<{ readonly surface: string; readonly count: number }>;
  readonly byDay: ReadonlyArray<{ readonly day: string; readonly count: number }>;
  readonly byReferrerClass: ReadonlyArray<{ readonly referrerClass: string; readonly count: number }>;
};

export type AdminAnalyticsPageProps = {
  readonly accessToken: string | null;
  readonly isAdmin: boolean;
  readonly locale?: 'fa' | 'en';
  readonly onBack?: () => void;
  readonly api?: PlatformApiClient;
};

export function AdminAnalyticsPage(props: AdminAnalyticsPageProps) {
  const isFa = props.locale !== 'en';
  const [summary, setSummary] = useState<TrafficSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      if (!props.accessToken) {
        setError(isFa ? 'برای مشاهدهٔ آمار وارد شوید.' : 'Sign in to view analytics.');
        setLoading(false);
        return;
      }
      if (!props.isAdmin) {
        setError(isFa ? 'دسترسی ادمین لازم است.' : 'Admin access required.');
        setLoading(false);
        return;
      }
      const client = props.api ?? new PlatformApiClient();
      try {
        const data = await client.getAdminAnalyticsTraffic(props.accessToken);
        if (!cancelled) {
          setSummary(data);
          void sendAnalyticsEvents(
            [{ eventName: 'admin_analytics_view', surface: 'admin' }],
            { accessToken: props.accessToken },
          );
        }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof PlatformApiHttpError && err.status === 403) {
          setError(isFa ? 'دسترسی ادمین لازم است.' : 'Admin access required.');
        } else {
          setError(isFa ? 'بارگذاری آمار ممکن نشد.' : 'Could not load analytics.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [props.accessToken, props.isAdmin, props.api, isFa]);

  return (
    <div
      dir={isFa ? 'rtl' : 'ltr'}
      data-app-view="admin-analytics"
      className="min-h-screen flex flex-col gap-6 bg-[var(--avp-bg)] text-[var(--avp-text)] p-8"
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm text-[var(--avp-text-secondary)]">AudioCode</p>
          <h1 className="text-2xl font-semibold">
            {isFa ? 'تحلیل ترافیک' : 'Traffic analytics'}
          </h1>
        </div>
        {props.onBack ? (
          <button type="button" className="avp-btn" onClick={props.onBack}>
            {isFa ? 'بازگشت' : 'Back'}
          </button>
        ) : null}
      </header>

      {loading ? (
        <p className="text-[var(--avp-text-secondary)]">
          {isFa ? 'در حال بارگذاری…' : 'Loading…'}
        </p>
      ) : null}

      {error ? (
        <p role="alert" className="text-red-600">
          {error}
        </p>
      ) : null}

      {summary ? (
        <section className="flex flex-col gap-4 max-w-3xl">
          <p className="text-[var(--avp-text-secondary)]">
            {summary.from} → {summary.to}
          </p>
          <p>
            {isFa ? 'رویدادها' : 'Events'}: {summary.totals.events}
            {' · '}
            {isFa ? 'کاربران یکتا' : 'Unique actors'}: {summary.totals.uniqueActors}
          </p>
          <div>
            <h2 className="text-lg font-medium mb-2">
              {isFa ? 'بر اساس رویداد' : 'By event'}
            </h2>
            <ul className="space-y-1">
              {summary.byEvent.map((row) => (
                <li key={row.eventName}>
                  {row.eventName}: {row.count}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h2 className="text-lg font-medium mb-2">
              {isFa ? 'بر اساس سطح' : 'By surface'}
            </h2>
            <ul className="space-y-1">
              {summary.bySurface.map((row) => (
                <li key={row.surface}>
                  {row.surface}: {row.count}
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}
    </div>
  );
}
