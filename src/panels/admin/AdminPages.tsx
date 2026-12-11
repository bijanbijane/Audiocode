import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { panelFetch, type PanelFreshness } from '../panelApiClient';
import { adminPath, type AdminPageId } from '../panelRoutes';
import { FreshnessBadge, PanelCard, PanelStateBlock } from '../PanelPrimitives';

type Kpi = { value: number | null; status: string; note?: string };

function useAdminFetch<T>(path: string | null, refreshKey = 0) {
  const [loading, setLoading] = useState(Boolean(path));
  const [error, setError] = useState<{ status: number; code: string; message: string } | null>(null);
  const [data, setData] = useState<T | null>(null);
  const [freshness, setFreshness] = useState<PanelFreshness>('FRESH');
  const [sourceAsOf, setSourceAsOf] = useState<string | undefined>();
  const [page, setPage] = useState<{ nextCursor: string | null; hasMore: boolean } | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!path) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    void panelFetch<T>(path).then((result) => {
      if (cancelled) return;
      setLoading(false);
      if (!result.ok) {
        setError({ status: result.status, code: result.code, message: result.message });
        setData(null);
        setPage(null);
        return;
      }
      setData(result.data);
      setFreshness(result.meta.freshness);
      setSourceAsOf(result.meta.sourceAsOf);
      setPage(
        result.page
          ? { nextCursor: result.page.nextCursor ?? null, hasMore: Boolean(result.page.hasMore) }
          : null,
      );
    });
    return () => {
      cancelled = true;
    };
  }, [path, refreshKey]);

  return { loading, error, data, freshness, sourceAsOf, page };
}

function KpiTile({
  title,
  kpi,
  isFa,
}: {
  title: string;
  kpi: Kpi;
  isFa: boolean;
}) {
  const unavailable = kpi.status === 'UNAVAILABLE' || kpi.value === null;
  return (
    <div
      className="rounded-xl border border-[var(--avp-border)] bg-[var(--avp-surface)] p-4"
      data-kpi-status={kpi.status}
    >
      <p className="text-xs text-[var(--avp-text-secondary)]">{title}</p>
      <p className="mt-2 text-2xl font-semibold text-[var(--avp-text)]">
        {unavailable ? (isFa ? 'ناموجود' : 'Unavailable') : kpi.value}
      </p>
      {kpi.note ? <p className="mt-2 text-xs text-[var(--avp-text-secondary)]">{kpi.note}</p> : null}
    </div>
  );
}

function Toolbar({
  freshness,
  sourceAsOf,
  isFa,
  onRefresh,
}: {
  freshness: PanelFreshness;
  sourceAsOf?: string;
  isFa: boolean;
  onRefresh: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <FreshnessBadge freshness={freshness} sourceAsOf={sourceAsOf} isFa={isFa} />
      <button type="button" className="avp-btn" onClick={onRefresh}>
        {isFa ? 'بازخوانی' : 'Refresh'}
      </button>
    </div>
  );
}

export function AdminOperationalPages({
  page,
  resourceId,
  isFa,
  openAuth,
}: {
  page: AdminPageId;
  resourceId: string | null;
  isFa: boolean;
  openAuth: () => void;
}) {
  const [refreshKey, setRefreshKey] = useState(0);
  const [search, setSearch] = useState('');
  const [cursor, setCursor] = useState<string | null>(null);
  const [targetUserId, setTargetUserId] = useState('');
  const [proposedRole, setProposedRole] = useState('PLATFORM_ADMIN');
  const [scope, setScope] = useState('STAGING');
  const [reason, setReason] = useState('');
  const [formMsg, setFormMsg] = useState('');
  const [incidentTitle, setIncidentTitle] = useState('');

  const path = useMemo(() => {
    if (page === 'login') return null;
    switch (page) {
      case 'overview':
        return '/api/v1/admin/overview';
      case 'users': {
        const params = new URLSearchParams({ limit: '50' });
        if (search.trim()) params.set('q', search.trim());
        if (cursor) params.set('cursor', cursor);
        return `/api/v1/admin/users?${params.toString()}`;
      }
      case 'user-detail':
        return resourceId ? `/api/v1/admin/users/${encodeURIComponent(resourceId)}` : null;
      case 'billing':
        return '/api/v1/admin/billing/summary';
      case 'analytics':
        return '/api/v1/admin/analytics/series';
      case 'shahab':
        return '/api/v1/admin/shahab/health';
      case 'infrastructure':
        return '/api/v1/admin/infrastructure/health';
      case 'security':
        return '/api/v1/admin/security/events';
      case 'access':
        return '/api/v1/admin/access/memberships';
      case 'audit':
        return '/api/v1/admin/audit-events';
      case 'support':
        return '/api/v1/admin/support-cases';
      case 'incidents':
        return resourceId
          ? `/api/v1/admin/incidents/${encodeURIComponent(resourceId)}`
          : '/api/v1/admin/incidents';
      default:
        return null;
    }
  }, [page, resourceId, search, cursor]);

  const grantsPath = page === 'access' ? '/api/v1/admin/access/grant-requests' : null;
  const { loading, error, data, freshness, sourceAsOf, page: pageMeta } = useAdminFetch<unknown>(path, refreshKey);
  const grants = useAdminFetch<{ requests: Array<Record<string, unknown>> }>(grantsPath, refreshKey);

  const refresh = useCallback(() => setRefreshKey((n) => n + 1), []);

  if (page === 'login') {
    return (
      <PanelCard title={isFa ? 'ورود ادمین' : 'Admin sign-in'}>
        <p className="mb-4 text-[var(--avp-text-secondary)]">
          {isFa
            ? 'ادمین با هویت Worker وارد می‌شود؛ نقش از membership سمت سرور است. ایمیل تأییدشده و MFA برای SUPER_ADMIN الزامی است.'
            : 'Admins use Worker identity; roles come from server memberships. Verified email and MFA are required for SUPER_ADMIN.'}
        </p>
        <button type="button" className="avp-btn avp-btn-primary" onClick={openAuth}>
          {isFa ? 'ورود' : 'Sign in'}
        </button>
      </PanelCard>
    );
  }

  if (error?.status === 401 || error?.code === 'UNAUTHENTICATED') {
    return (
      <div className="space-y-4">
        <PanelStateBlock state="unauthenticated" isFa={isFa} />
        <a className="avp-btn avp-btn-primary" href={adminPath('login')}>
          {isFa ? 'صفحه ورود ادمین' : 'Admin login page'}
        </a>
      </div>
    );
  }
  if (loading) return <PanelStateBlock state="loading" isFa={isFa} />;
  if (error?.status === 403) {
    const mfa = error.code === 'MFA_REQUIRED' || error.code === 'EMAIL_VERIFICATION_REQUIRED';
    return (
      <PanelStateBlock
        state="denied"
        isFa={isFa}
        message={
          mfa
            ? error.message
            : isFa
              ? 'این حساب System Admin نیست یا قابلیت لازم را ندارد.'
              : 'This account is not a System Admin or lacks the required capability.'
        }
      />
    );
  }
  if (error) return <PanelStateBlock state="error" isFa={isFa} message={error.message} />;

  const overview = data as {
    environment?: string;
    roles?: string[];
    scopes?: string[];
    kpis?: Record<string, Kpi>;
  } | null;

  return (
    <div className="space-y-4">
      <Toolbar freshness={freshness} sourceAsOf={sourceAsOf} isFa={isFa} onRefresh={refresh} />

      {page === 'overview' && overview ? (
        <div className="space-y-4">
          <PanelCard title={isFa ? 'نمای عملیاتی' : 'Operations overview'}>
            <p className="text-sm text-[var(--avp-text-secondary)]">
              {isFa ? 'محیط' : 'Environment'}: {overview.environment ?? 'UNKNOWN'} · roles:{' '}
              {(overview.roles ?? []).join(', ') || '—'} · scopes: {(overview.scopes ?? []).join(', ') || '—'}
            </p>
          </PanelCard>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {Object.entries(overview.kpis ?? {}).map(([key, kpi]) => (
              <KpiTile key={key} title={key} kpi={kpi} isFa={isFa} />
            ))}
          </div>
        </div>
      ) : null}

      {page === 'users' ? (
        <PanelCard title={isFa ? 'کاربران' : 'Users'}>
          <form
            className="mb-4 flex flex-wrap gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              setCursor(null);
              refresh();
            }}
          >
            <label className="sr-only" htmlFor="admin-users-q">
              {isFa ? 'جستجو' : 'Search'}
            </label>
            <input
              id="admin-users-q"
              className="avp-input min-w-[16rem] flex-1"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isFa ? 'جستجوی ایمیل' : 'Search email'}
            />
            <button type="submit" className="avp-btn avp-btn-primary">
              {isFa ? 'جستجو' : 'Search'}
            </button>
          </form>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--avp-border)] text-start text-[var(--avp-text-secondary)]">
                  <th className="px-2 py-2 font-medium">{isFa ? 'ایمیل' : 'Email'}</th>
                  <th className="px-2 py-2 font-medium">{isFa ? 'وضعیت' : 'Status'}</th>
                  <th className="px-2 py-2 font-medium">{isFa ? 'ایجاد' : 'Created'}</th>
                </tr>
              </thead>
              <tbody>
                {Array.isArray(data)
                  ? (data as Array<{ user_id?: string; userId?: string; email: string; status: string; created_at?: string }>).map(
                      (user) => {
                        const id = user.user_id ?? user.userId ?? '';
                        return (
                          <tr key={id} className="border-b border-[var(--avp-border)]/60">
                            <td className="px-2 py-2">
                              <a className="text-[var(--avp-brand)] underline" href={adminPath('user-detail', id)}>
                                {user.email}
                              </a>
                            </td>
                            <td className="px-2 py-2">{user.status}</td>
                            <td className="px-2 py-2">{user.created_at ?? '—'}</td>
                          </tr>
                        );
                      },
                    )
                  : null}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              className="avp-btn"
              disabled={!pageMeta?.hasMore || !pageMeta.nextCursor}
              onClick={() => {
                if (pageMeta?.nextCursor) setCursor(pageMeta.nextCursor);
              }}
            >
              {isFa ? 'صفحه بعد' : 'Next page'}
            </button>
            {cursor ? (
              <button
                type="button"
                className="avp-btn"
                onClick={() => {
                  setCursor(null);
                  refresh();
                }}
              >
                {isFa ? 'از ابتدا' : 'Reset'}
              </button>
            ) : null}
          </div>
        </PanelCard>
      ) : null}

      {page === 'user-detail' && data ? (
        <PanelCard title={isFa ? 'جزئیات کاربر' : 'User detail'}>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            {Object.entries(data as Record<string, unknown>).map(([key, value]) => (
              <div key={key} className="rounded-lg border border-[var(--avp-border)] p-3">
                <dt className="text-xs text-[var(--avp-text-secondary)]">{key}</dt>
                <dd className="mt-1 break-all font-mono text-xs">{typeof value === 'object' ? JSON.stringify(value) : String(value)}</dd>
              </div>
            ))}
          </dl>
        </PanelCard>
      ) : null}

      {page === 'access' ? (
        <div className="space-y-4">
          <PanelCard title={isFa ? 'عضویت‌ها' : 'Memberships'}>
            <ul className="space-y-2 text-sm">
              {Array.isArray((data as { memberships?: unknown[] })?.memberships)
                ? ((data as { memberships: Array<Record<string, unknown>> }).memberships).map((row) => (
                    <li key={String(row.membership_id)} className="rounded-lg border border-[var(--avp-border)] p-3">
                      <div className="font-medium">
                        {String(row.role)} · {String(row.scope)} · {String(row.status)}
                      </div>
                      <div className="text-xs text-[var(--avp-text-secondary)]">{String(row.user_id)}</div>
                    </li>
                  ))
                : <PanelStateBlock state="empty" isFa={isFa} />}
            </ul>
          </PanelCard>
          <PanelCard title={isFa ? 'درخواست دسترسی' : 'Grant request'}>
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                void panelFetch('/api/v1/admin/access/grant-requests', {
                  method: 'POST',
                  body: JSON.stringify({
                    targetUserId,
                    proposedRole,
                    action: 'GRANT',
                    scope,
                    reason,
                    idempotencyKey: `ui_${Date.now()}`,
                  }),
                }).then((result) => {
                  setFormMsg(result.ok ? (isFa ? 'درخواست ثبت شد.' : 'Request created.') : result.message);
                  if (result.ok) refresh();
                });
              }}
            >
              <input
                className="avp-input w-full"
                value={targetUserId}
                onChange={(e) => setTargetUserId(e.target.value)}
                placeholder="targetUserId"
                required
              />
              <div className="flex flex-wrap gap-2">
                <select className="avp-input" value={proposedRole} onChange={(e) => setProposedRole(e.target.value)}>
                  {['PLATFORM_ADMIN', 'SUPPORT_ADMIN', 'BILLING_ADMIN', 'SECURITY_ADMIN', 'ANALYST', 'OPERATIONS_ADMIN', 'SUPER_ADMIN'].map(
                    (role) => (
                      <option key={role} value={role}>
                        {role}
                      </option>
                    ),
                  )}
                </select>
                <select className="avp-input" value={scope} onChange={(e) => setScope(e.target.value)}>
                  {['STAGING', 'GLOBAL', 'PRODUCTION'].map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                className="avp-input w-full min-h-[5rem]"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={isFa ? 'دلیل (≥۸ نویسه)' : 'Reason (≥8 chars)'}
                minLength={8}
                required
              />
              <button type="submit" className="avp-btn avp-btn-primary">
                {isFa ? 'ثبت درخواست' : 'Submit request'}
              </button>
              {formMsg ? <p className="text-sm text-[var(--avp-text-secondary)]">{formMsg}</p> : null}
            </form>
          </PanelCard>
          <PanelCard title={isFa ? 'درخواست‌های در انتظار' : 'Pending requests'}>
            <ul className="space-y-2 text-sm">
              {Array.isArray(grants.data?.requests)
                ? grants.data!.requests.map((row) => (
                    <li key={String(row.request_id)} className="rounded-lg border border-[var(--avp-border)] p-3">
                      <div>
                        {String(row.action)} {String(row.proposed_role)} @ {String(row.scope)} → {String(row.status)}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="avp-btn avp-btn-primary"
                          onClick={() => {
                            void panelFetch(`/api/v1/admin/access/grant-requests/${row.request_id}/approve`, {
                              method: 'POST',
                              body: JSON.stringify({}),
                            }).then(refresh);
                          }}
                        >
                          {isFa ? 'تأیید' : 'Approve'}
                        </button>
                        <button
                          type="button"
                          className="avp-btn"
                          onClick={() => {
                            void panelFetch(`/api/v1/admin/access/grant-requests/${row.request_id}/reject`, {
                              method: 'POST',
                              body: JSON.stringify({}),
                            }).then(refresh);
                          }}
                        >
                          {isFa ? 'رد' : 'Reject'}
                        </button>
                      </div>
                    </li>
                  ))
                : <PanelStateBlock state="empty" isFa={isFa} />}
            </ul>
          </PanelCard>
        </div>
      ) : null}

      {page === 'audit' ? (
        <PanelCard title={isFa ? 'خط زمانی ممیزی' : 'Audit timeline'}>
          <ol className="space-y-2">
            {Array.isArray((data as { events?: unknown[] })?.events)
              ? ((data as { events: Array<Record<string, unknown>> }).events).map((event) => (
                  <li key={String(event.event_id)} className="rounded-lg border border-[var(--avp-border)] p-3 text-sm">
                    <div className="font-medium">
                      {String(event.action)} · {String(event.outcome)} · {String(event.capability)}
                    </div>
                    <div className="text-xs text-[var(--avp-text-secondary)]">
                      {String(event.occurred_at)} · {String(event.actor_id ?? 'system')} · {String(event.target_type)}/
                      {String(event.target_id ?? '—')}
                    </div>
                  </li>
                ))
              : <PanelStateBlock state="empty" isFa={isFa} />}
          </ol>
        </PanelCard>
      ) : null}

      {page === 'support' ? (
        <PanelCard title={isFa ? 'پرونده‌های پشتیبانی' : 'Support cases'}>
          <ul className="space-y-2 text-sm">
            {Array.isArray((data as { cases?: unknown[] })?.cases)
              ? ((data as { cases: Array<Record<string, unknown>> }).cases).map((row) => (
                  <li key={String(row.case_id)} className="rounded-lg border border-[var(--avp-border)] p-3">
                    <div className="font-medium">{String(row.subject ?? row.case_id)}</div>
                    <div className="text-xs text-[var(--avp-text-secondary)]">
                      {String(row.status)} · {String(row.priority)} · {String(row.user_id)}
                    </div>
                    <button
                      type="button"
                      className="avp-btn mt-2"
                      onClick={() => {
                        void panelFetch(`/api/v1/admin/support-cases/${row.case_id}/assign`, {
                          method: 'POST',
                          body: JSON.stringify({}),
                        }).then(refresh);
                      }}
                    >
                      {isFa ? 'واگذاری به من' : 'Assign to me'}
                    </button>
                  </li>
                ))
              : <PanelStateBlock state="empty" isFa={isFa} />}
          </ul>
        </PanelCard>
      ) : null}

      {page === 'incidents' ? (
        <div className="space-y-4">
          {!resourceId ? (
            <PanelCard title={isFa ? 'حوادث' : 'Incidents'}>
              <form
                className="mb-4 flex flex-wrap gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void panelFetch('/api/v1/admin/incidents', {
                    method: 'POST',
                    body: JSON.stringify({ title: incidentTitle, severity: 'SEV3' }),
                  }).then((result) => {
                    setFormMsg(result.ok ? (isFa ? 'حادثه ایجاد شد.' : 'Incident created.') : result.message);
                    if (result.ok) {
                      setIncidentTitle('');
                      refresh();
                    }
                  });
                }}
              >
                <input
                  className="avp-input min-w-[16rem] flex-1"
                  value={incidentTitle}
                  onChange={(e) => setIncidentTitle(e.target.value)}
                  placeholder={isFa ? 'عنوان حادثه' : 'Incident title'}
                  required
                />
                <button type="submit" className="avp-btn avp-btn-primary">
                  {isFa ? 'ایجاد' : 'Create'}
                </button>
              </form>
              {formMsg ? <p className="mb-3 text-sm text-[var(--avp-text-secondary)]">{formMsg}</p> : null}
              <ul className="space-y-2 text-sm">
                {Array.isArray((data as { incidents?: unknown[] })?.incidents)
                  ? ((data as { incidents: Array<Record<string, unknown>> }).incidents).map((row) => (
                      <li key={String(row.incident_id)}>
                        <a className="text-[var(--avp-brand)] underline" href={adminPath('incidents', String(row.incident_id))}>
                          {String(row.title)} · {String(row.state)}
                        </a>
                      </li>
                    ))
                  : <PanelStateBlock state="empty" isFa={isFa} />}
              </ul>
            </PanelCard>
          ) : (
            <PanelCard title={isFa ? 'جزئیات حادثه' : 'Incident detail'}>
              <dl className="grid gap-2 text-sm sm:grid-cols-2">
                {Object.entries(((data as { incident?: Record<string, unknown> })?.incident ?? {}) as Record<string, unknown>).map(
                  ([key, value]) => (
                    <div key={key} className="rounded-lg border border-[var(--avp-border)] p-3">
                      <dt className="text-xs text-[var(--avp-text-secondary)]">{key}</dt>
                      <dd className="mt-1 font-mono text-xs">{String(value)}</dd>
                    </div>
                  ),
                )}
              </dl>
            </PanelCard>
          )}
        </div>
      ) : null}

      {page === 'shahab' || page === 'infrastructure' ? (
        <PanelCard title={page === 'shahab' ? 'SHAHAB' : isFa ? 'زیرساخت' : 'Infrastructure'}>
          <PanelStateBlock
            state="empty"
            isFa={isFa}
            message={
              isFa
                ? 'وضعیت صادقانه: سرویس‌های ابری در این مسیر provision نشده‌اند یا فقط خواندنی هستند.'
                : 'Honest empty/unavailable state: cloud services are not provisioned or are read-only here.'
            }
          />
          {data ? (
            <pre className="mt-3 overflow-auto rounded-xl border border-[var(--avp-border)] bg-[var(--avp-bg)] p-4 text-xs">
              {JSON.stringify(data, null, 2)}
            </pre>
          ) : null}
        </PanelCard>
      ) : null}

      {page === 'billing' || page === 'analytics' || page === 'security' ? (
        <PanelCard title={page}>
          {data ? (
            <pre className="overflow-auto rounded-xl border border-[var(--avp-border)] bg-[var(--avp-bg)] p-4 text-xs">
              {JSON.stringify(data, null, 2)}
            </pre>
          ) : (
            <PanelStateBlock state="empty" isFa={isFa} />
          )}
        </PanelCard>
      ) : null}
    </div>
  );
}
