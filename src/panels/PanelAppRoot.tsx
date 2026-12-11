import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { usePlatformAccount } from '../platform/PlatformAccountContext';
import { panelFetch, type PanelFreshness } from './panelApiClient';
import {
  ACCOUNT_NAV,
  ADMIN_NAV,
  accountPath,
  adminPath,
  parsePanelRoute,
  type AccountPageId,
  type AdminPageId,
  type ParsedPanelRoute,
} from './panelRoutes';
import { FreshnessBadge, JsonPreview, PanelCard, PanelStateBlock } from './PanelPrimitives';

function useLocale(): 'fa' | 'en' {
  const [locale, setLocale] = useState<'fa' | 'en'>(() =>
    typeof document !== 'undefined' && document.documentElement.lang.toLowerCase().startsWith('en')
      ? 'en'
      : 'fa',
  );
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const sync = () =>
      setLocale(document.documentElement.lang.toLowerCase().startsWith('en') ? 'en' : 'fa');
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    return () => observer.disconnect();
  }, []);
  return locale;
}

function usePanelData<T>(path: string | null, refreshKey = 0) {
  const [loading, setLoading] = useState(Boolean(path));
  const [error, setError] = useState<{ status: number; code: string; message: string } | null>(null);
  const [data, setData] = useState<T | null>(null);
  const [freshness, setFreshness] = useState<PanelFreshness>('FRESH');
  const [sourceAsOf, setSourceAsOf] = useState<string | undefined>();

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
        return;
      }
      setData(result.data);
      setFreshness(result.meta.freshness);
      setSourceAsOf(result.meta.sourceAsOf);
    });
    return () => {
      cancelled = true;
    };
  }, [path, refreshKey]);

  return { loading, error, data, freshness, sourceAsOf };
}

function ShellNav({
  items,
  activeHref,
  isFa,
}: {
  items: ReadonlyArray<{ href: string; label: string }>;
  activeHref: string;
  isFa: boolean;
}) {
  return (
    <nav aria-label={isFa ? 'ناوبری پنل' : 'Panel navigation'} className="flex flex-col gap-1 p-3">
      {items.map((item) => {
        const active = activeHref === item.href || activeHref.startsWith(`${item.href}/`);
        return (
          <a
            key={item.href}
            href={item.href}
            className={
              active
                ? 'rounded-lg bg-[var(--avp-primary)]/15 px-3 py-2 text-sm font-medium text-[var(--avp-text)]'
                : 'rounded-lg px-3 py-2 text-sm text-[var(--avp-text-secondary)] hover:bg-[var(--avp-bg)]'
            }
            aria-current={active ? 'page' : undefined}
          >
            {item.label}
          </a>
        );
      })}
    </nav>
  );
}

function AccountPage({
  page,
  resourceId,
  isFa,
  openAuth,
}: {
  page: AccountPageId;
  resourceId: string | null;
  isFa: boolean;
  openAuth: () => void;
}) {
  const [refreshKey, setRefreshKey] = useState(0);
  const path = useMemo(() => {
    switch (page) {
      case 'overview':
        return '/api/v1/account/overview';
      case 'profile':
        return '/api/v1/account/profile';
      case 'usage':
        return '/api/v1/account/usage?limit=50';
      case 'subscription':
        return '/api/v1/account/subscription';
      case 'devices':
        return '/api/v1/account/devices';
      case 'security':
        return '/api/v1/account/security';
      case 'notifications':
        return '/api/v1/account/notifications';
      case 'support':
        return resourceId
          ? `/api/v1/account/support-cases/${encodeURIComponent(resourceId)}`
          : '/api/v1/account/support-cases';
      case 'integrations':
      case 'storage':
      case 'workspace':
      case 'shahab-local':
        return null;
      default:
        return null;
    }
  }, [page, resourceId]);

  const { loading, error, data, freshness, sourceAsOf } = usePanelData<unknown>(path, refreshKey);
  const [supportSubject, setSupportSubject] = useState('');
  const [supportBody, setSupportBody] = useState('');
  const [supportMsg, setSupportMsg] = useState('');
  const [displayName, setDisplayName] = useState('');

  if (page === 'storage' || page === 'workspace' || page === 'shahab-local' || page === 'integrations') {
    const copy = {
      storage: {
        fa: 'پروژه‌ها، صوت و رونوشت‌ها فقط در IndexedDB/OPFS همین مرورگر نگه داشته می‌شوند و به داشبورد ابری همگام نمی‌شوند.',
        en: 'Projects, audio and transcripts stay in this browser IndexedDB/OPFS and are not synced to the cloud dashboard.',
      },
      workspace: {
        fa: 'برای کار روی فایل‌های محلی به /projects و /studio بروید. ورود به حساب اختیاری است.',
        en: 'Use /projects and /studio for local files. Account sign-in remains optional.',
      },
      'shahab-local': {
        fa: 'وضعیت موتور شهاب فقط به‌صورت محلی نمایش داده می‌شود؛ مسیر ابری برای محتوای صوت وجود ندارد.',
        en: 'SHAHAB engine status is local-only; there is no cloud path for audio content.',
      },
      integrations: {
        fa: 'یکپارچه‌سازی سازمانی جدا از System Admin است و تا تأیید membership پایدار در این پنل فقط توضیح داده می‌شود.',
        en: 'Organization integrations stay separate from System Admin and are explained only until durable membership is verified.',
      },
    } as const;
    return (
      <PanelCard title={isFa ? 'مرز محلی' : 'Local boundary'}>
        <p className="text-[var(--avp-text-secondary)]">{isFa ? copy[page].fa : copy[page].en}</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <a className="avp-btn avp-btn-primary" href="/projects">
            {isFa ? 'پروژه‌های محلی' : 'Local projects'}
          </a>
          <a className="avp-btn" href="/studio">
            Studio
          </a>
        </div>
      </PanelCard>
    );
  }

  if (error?.status === 401 || error?.code === 'UNAUTHENTICATED') {
    return (
      <div className="space-y-4">
        <PanelStateBlock state="unauthenticated" isFa={isFa} />
        <button type="button" className="avp-btn avp-btn-primary" onClick={openAuth}>
          {isFa ? 'ورود' : 'Sign in'}
        </button>
      </div>
    );
  }

  if (loading) return <PanelStateBlock state="loading" isFa={isFa} />;
  if (error?.status === 403) return <PanelStateBlock state="denied" isFa={isFa} message={error.message} />;
  if (error) return <PanelStateBlock state="error" isFa={isFa} message={error.message} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FreshnessBadge freshness={freshness} sourceAsOf={sourceAsOf} isFa={isFa} />
        <button type="button" className="avp-btn" onClick={() => setRefreshKey((n) => n + 1)}>
          {isFa ? 'بازخوانی' : 'Refresh'}
        </button>
      </div>

      {page === 'overview' && data ? (
        <PanelCard
          title={isFa ? 'نمای حساب' : 'Account overview'}
          actions={
            <a className="avp-btn avp-btn-primary" href="/projects">
              {isFa ? 'باز کردن پروژه‌ها' : 'Open projects'}
            </a>
          }
        >
          <JsonPreview value={data} />
        </PanelCard>
      ) : null}

      {page === 'profile' && data ? (
        <PanelCard title={isFa ? 'پروفایل' : 'Profile'}>
          <JsonPreview value={data} />
          <form
            className="mt-4 flex flex-wrap gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void panelFetch('/api/v1/account/profile', {
                method: 'PATCH',
                body: JSON.stringify({ displayName }),
              }).then(() => setRefreshKey((n) => n + 1));
            }}
          >
            <input
              className="avp-input min-w-[16rem] flex-1"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder={isFa ? 'نام نمایشی' : 'Display name'}
              maxLength={128}
            />
            <button type="submit" className="avp-btn avp-btn-primary">
              {isFa ? 'ذخیره' : 'Save'}
            </button>
          </form>
        </PanelCard>
      ) : null}

      {page === 'devices' && data ? (
        <PanelCard title={isFa ? 'دستگاه‌ها و لایسنس' : 'Devices and licenses'}>
          <JsonPreview value={data} />
          <div className="mt-4 space-y-2">
            {Array.isArray((data as { devices?: Array<{ deviceId: string }> }).devices)
              ? ((data as { devices: Array<{ deviceId: string; revokedAt?: string | null }> }).devices).map(
                  (device) => (
                    <div key={device.deviceId} className="flex items-center justify-between gap-3 rounded-lg border border-[var(--avp-border)] p-3">
                      <code className="text-xs">{device.deviceId.slice(0, 12)}…</code>
                      <button
                        type="button"
                        className="avp-btn"
                        disabled={Boolean(device.revokedAt)}
                        onClick={() => {
                          void panelFetch(`/api/v1/account/devices/${device.deviceId}/revoke`, {
                            method: 'POST',
                            body: JSON.stringify({ idempotencyKey: `revoke_${device.deviceId}_${Date.now()}` }),
                          }).then(() => setRefreshKey((n) => n + 1));
                        }}
                      >
                        {isFa ? 'لغو' : 'Revoke'}
                      </button>
                    </div>
                  ),
                )
              : null}
          </div>
        </PanelCard>
      ) : null}

      {page === 'support' ? (
        <PanelCard title={isFa ? 'پشتیبانی' : 'Support'}>
          {data ? <JsonPreview value={data} /> : <PanelStateBlock state="empty" isFa={isFa} />}
          {!resourceId ? (
            <form
              className="mt-4 space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                void panelFetch('/api/v1/account/support-cases', {
                  method: 'POST',
                  body: JSON.stringify({
                    category: 'TECHNICAL',
                    subject: supportSubject,
                    description: supportBody,
                  }),
                }).then((result) => {
                  if (result.ok) {
                    setSupportSubject('');
                    setSupportBody('');
                    setSupportMsg(isFa ? 'درخواست ثبت شد.' : 'Case created.');
                    setRefreshKey((n) => n + 1);
                  } else {
                    setSupportMsg(result.message);
                  }
                });
              }}
            >
              <input
                className="avp-input w-full"
                value={supportSubject}
                onChange={(e) => setSupportSubject(e.target.value)}
                placeholder={isFa ? 'موضوع' : 'Subject'}
                required
                minLength={3}
              />
              <textarea
                className="avp-input w-full min-h-[8rem]"
                value={supportBody}
                onChange={(e) => setSupportBody(e.target.value)}
                placeholder={isFa ? 'توضیح بدون رمز/مسیر فایل/رونوشت' : 'Description without secrets/paths/transcripts'}
                required
              />
              <button type="submit" className="avp-btn avp-btn-primary">
                {isFa ? 'ارسال' : 'Submit'}
              </button>
              {supportMsg ? <p className="text-sm text-[var(--avp-text-secondary)]">{supportMsg}</p> : null}
            </form>
          ) : null}
        </PanelCard>
      ) : null}

      {page !== 'overview' &&
      page !== 'profile' &&
      page !== 'devices' &&
      page !== 'support' &&
      data ? (
        <PanelCard title={page}>
          <JsonPreview value={data} />
        </PanelCard>
      ) : null}

      {!data && !loading && !error ? <PanelStateBlock state="empty" isFa={isFa} /> : null}
    </div>
  );
}

function AdminPage({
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
  const path = useMemo(() => {
    if (page === 'login') return null;
    switch (page) {
      case 'overview':
        return '/api/v1/admin/overview';
      case 'users':
        return '/api/v1/admin/users?limit=50';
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
        return resourceId ? `/api/v1/admin/incidents/${encodeURIComponent(resourceId)}` : null;
      default:
        return null;
    }
  }, [page, resourceId]);

  const { loading, error, data, freshness, sourceAsOf } = usePanelData<unknown>(path, refreshKey);

  if (page === 'login') {
    return (
      <PanelCard title={isFa ? 'ورود ادمین' : 'Admin sign-in'}>
        <p className="mb-4 text-[var(--avp-text-secondary)]">
          {isFa
            ? 'ادمین با همان هویت Cloudflare Worker وارد می‌شود؛ نقش از membership سمت سرور خوانده می‌شود نه از توکن دستی.'
            : 'Admins sign in with the Cloudflare Worker identity; roles come from server-side memberships, not a manual bearer token.'}
        </p>
        <button type="button" className="avp-btn avp-btn-primary" onClick={openAuth}>
          {isFa ? 'ورود' : 'Sign in'}
        </button>
      </PanelCard>
    );
  }

  if (page === 'incidents' && !resourceId) {
    return (
      <PanelCard title={isFa ? 'حوادث' : 'Incidents'}>
        <PanelStateBlock
          state="empty"
          isFa={isFa}
          message={
            isFa
              ? 'شناسه حادثه را از مسیر /admin/incidents/:id باز کنید. ایجاد حادثه فقط از API مدیریتی مجاز است.'
              : 'Open an incident via /admin/incidents/:id. Creation is API-governed only.'
          }
        />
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
    return (
      <PanelStateBlock
        state="denied"
        isFa={isFa}
        message={
          isFa
            ? 'این حساب System Admin نیست. نقش سازمان به دسترسی سراسری تبدیل نمی‌شود.'
            : 'This account is not a System Admin. Organization roles never imply platform administration.'
        }
      />
    );
  }
  if (error) return <PanelStateBlock state="error" isFa={isFa} message={error.message} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FreshnessBadge freshness={freshness} sourceAsOf={sourceAsOf} isFa={isFa} />
        <button type="button" className="avp-btn" onClick={() => setRefreshKey((n) => n + 1)}>
          {isFa ? 'بازخوانی' : 'Refresh'}
        </button>
      </div>
      <PanelCard title={page}>
        {data ? <JsonPreview value={data} /> : <PanelStateBlock state="empty" isFa={isFa} />}
        {page === 'users' && data && Array.isArray((data as unknown[])) ? (
          <ul className="mt-4 space-y-2">
            {(data as Array<{ userId: string; email: string }>).map((user) => (
              <li key={user.userId}>
                <a className="text-[var(--avp-primary)] underline" href={adminPath('user-detail', user.userId)}>
                  {user.email}
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </PanelCard>
    </div>
  );
}

export const PanelAppRoot: React.FC<{ route?: ParsedPanelRoute }> = ({ route: routeProp }) => {
  const locale = useLocale();
  const isFa = locale === 'fa';
  const account = usePlatformAccount();
  const [route, setRoute] = useState<ParsedPanelRoute>(() => routeProp ?? parsePanelRoute());

  useEffect(() => {
    const onPop = () => setRoute(parsePanelRoute());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (routeProp) setRoute(routeProp);
  }, [routeProp]);

  const openAuth = useCallback(() => {
    account?.openAuthDialog('login');
  }, [account]);

  if (!route.isPanel || !route.appView) {
    return <PanelStateBlock state="error" isFa={isFa} message={isFa ? 'مسیر پنل نامعتبر است.' : 'Invalid panel route.'} />;
  }

  const accountItems = ACCOUNT_NAV.map((item) => ({
    href: accountPath(item.id),
    label: isFa ? item.fa : item.en,
  }));
  const adminItems = [
    { href: adminPath('login'), label: isFa ? 'ورود' : 'Login' },
    ...ADMIN_NAV.map((item) => ({
      href: adminPath(item.id),
      label: isFa ? item.fa : item.en,
    })),
  ];

  const activeHref =
    route.appView === 'account'
      ? accountPath(route.accountPage ?? 'overview')
      : adminPath(route.adminPage ?? 'overview', route.resourceId);

  return (
    <div
      dir={isFa ? 'rtl' : 'ltr'}
      data-app-view={route.appView}
      className="min-h-screen bg-[var(--avp-bg)] text-[var(--avp-text)]"
    >
      <header className="border-b border-[var(--avp-border)] bg-[var(--avp-surface)]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div>
            <p className="text-xs uppercase tracking-wide text-[var(--avp-text-secondary)]">
              {route.appView === 'account'
                ? isFa
                  ? 'داشبورد حساب'
                  : 'Account dashboard'
                : isFa
                  ? 'کنسول ادمین سازمانی'
                  : 'Enterprise admin console'}
            </p>
            <h1 className="text-xl font-semibold">آواپرداز / AudioCode</h1>
          </div>
          <div className="flex flex-wrap gap-2">
            <a className="avp-btn" href="/projects">
              {isFa ? 'پروژه‌ها' : 'Projects'}
            </a>
            {route.appView === 'account' ? (
              <a className="avp-btn" href="/admin">
                Admin
              </a>
            ) : (
              <a className="avp-btn" href="/account">
                Account
              </a>
            )}
            {account?.snapshot.status === 'authenticated' ? (
              <button type="button" className="avp-btn" onClick={() => account.logout()}>
                {isFa ? 'خروج' : 'Sign out'}
              </button>
            ) : (
              <button type="button" className="avp-btn avp-btn-primary" onClick={openAuth}>
                {isFa ? 'ورود' : 'Sign in'}
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-7xl gap-4 px-4 py-6 lg:grid-cols-[16rem_1fr]">
        <aside className="h-fit rounded-2xl border border-[var(--avp-border)] bg-[var(--avp-surface)]">
          <ShellNav
            items={route.appView === 'account' ? accountItems : adminItems}
            activeHref={activeHref}
            isFa={isFa}
          />
        </aside>
        <main>
          {route.appView === 'account' && route.accountPage ? (
            <AccountPage
              page={route.accountPage}
              resourceId={route.resourceId}
              isFa={isFa}
              openAuth={openAuth}
            />
          ) : null}
          {route.appView === 'admin' && route.adminPage ? (
            <AdminPage
              page={route.adminPage}
              resourceId={route.resourceId}
              isFa={isFa}
              openAuth={openAuth}
            />
          ) : null}
        </main>
      </div>
    </div>
  );
};

export default PanelAppRoot;
