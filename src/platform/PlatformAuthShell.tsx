import React, { useEffect, useMemo, useState } from 'react';
import {
  PlatformAuthSessionManager,
  type PlatformAuthSnapshot,
} from './PlatformAuthSession';

const initialSnapshot: PlatformAuthSnapshot = {
  status: 'initializing',
  session: null,
  errorCode: null,
};

function errorMessage(code: string | null, locale: 'fa' | 'en'): string {
  const messages: Record<string, string> = {
    INVALID_EMAIL: 'نشانی ایمیل معتبر نیست.',
    WEAK_PASSWORD: 'رمز عبور باید حداقل ۱۰ نویسه داشته باشد.',
    EMAIL_ALREADY_EXISTS: 'این ایمیل قبلاً ثبت شده است.',
    INVALID_CREDENTIALS: 'ایمیل یا رمز عبور نادرست است.',
    RATE_LIMITED: 'تعداد درخواست‌ها بیش از حد مجاز است. کمی بعد دوباره تلاش کنید.',
    RATE_LIMIT_UNAVAILABLE: 'سرویس احراز هویت موقتاً در دسترس نیست.',
    PLATFORM_SIGNING_NOT_CONFIGURED: 'سرویس احراز هویت هنوز پیکربندی نشده است.',
    SESSION_STORAGE_UNAVAILABLE: 'ذخیره‌سازی امن نشست در این مرورگر در دسترس نیست.',
    PLATFORM_API_SESSION_RESPONSE_INVALID: 'پاسخ سرویس احراز هویت معتبر نیست.',
  };
  if (!code) return '';
  if (locale === 'en') {
    const englishMessages: Record<string, string> = {
      INVALID_EMAIL: 'Enter a valid email address.',
      WEAK_PASSWORD: 'Password must contain at least 10 characters.',
      EMAIL_ALREADY_EXISTS: 'An account with this email already exists.',
      INVALID_CREDENTIALS: 'The email or password is incorrect.',
      RATE_LIMITED: 'Too many requests. Try again shortly.',
      RATE_LIMIT_UNAVAILABLE: 'Authentication is temporarily unavailable.',
      PLATFORM_SIGNING_NOT_CONFIGURED: 'Authentication is not configured yet.',
      SESSION_STORAGE_UNAVAILABLE: 'Secure session storage is unavailable in this browser.',
      PLATFORM_API_SESSION_RESPONSE_INVALID: 'The authentication service returned an invalid response.',
    };
    return englishMessages[code] ?? 'Sign-in or sign-up failed. Check the service and try again.';
  }
  return messages[code] ?? 'ورود یا ثبت‌نام انجام نشد. وضعیت سرویس را بررسی کنید.';
}

export function PlatformAuthShell({ children }: { readonly children: React.ReactNode }) {
  const manager = useMemo(() => new PlatformAuthSessionManager(), []);
  const [snapshot, setSnapshot] = useState<PlatformAuthSnapshot>(initialSnapshot);
  const [locale, setLocale] = useState<'fa' | 'en'>(() =>
    typeof document !== 'undefined' && document.documentElement.lang.toLowerCase().startsWith('en') ? 'en' : 'fa',
  );
  const isFa = locale === 'fa';
  const [studioView, setStudioView] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const syncLocale = () => setLocale(
      document.documentElement.lang.toLowerCase().startsWith('en') ? 'en' : 'fa',
    );
    syncLocale();
    const observer = new MutationObserver(syncLocale);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const syncView = () => setStudioView(document.documentElement.dataset.appView === 'studio');
    syncView();
    const observer = new MutationObserver(syncView);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-app-view'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const unsubscribe = manager.subscribe(setSnapshot);
    manager.initialize();
    return unsubscribe;
  }, [manager]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      if (mode === 'register') await manager.register(email, password);
      else await manager.login(email, password);
      setPassword('');
      setDialogOpen(false);
    } catch {
      // The manager publishes a safe error code; credentials are never included.
    } finally {
      setBusy(false);
    }
  }

  function logout() {
    try {
      manager.logout();
    } catch {
      // Keep the session visible if storage could not be cleared.
    }
  }

  const authenticated = snapshot.status === 'authenticated' && snapshot.session !== null;
  const controlStyle: React.CSSProperties = {
    border: '1px solid rgba(120,130,145,.35)',
    borderRadius: 9,
    background: 'var(--panel-bg, #17191f)',
    color: 'var(--text-primary, #f3f4f6)',
    padding: '8px 12px',
    font: 'inherit',
    cursor: 'pointer',
  };

  return (
    <>
      {children}
      <div style={{
        position: 'fixed',
        zIndex: 40,
        top: studioView ? 112 : 'max(12px, env(safe-area-inset-top))',
        right: studioView ? 'clamp(12px, 28vw, 380px)' : 12,
        display: 'flex',
        gap: 8,
        alignItems: 'center',
      }}>
        {snapshot.status === 'initializing' ? (
          <span role="status" style={{ ...controlStyle, opacity: 0.75 }}>{isFa ? 'در حال بازیابی نشست…' : 'Restoring session…'}</span>
        ) : authenticated ? (
          <>
            <span title={snapshot.session!.userId} style={{ ...controlStyle, maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {isFa ? 'حساب: ' : 'Account: '}{snapshot.session!.userId.slice(0, 16)}
            </span>
            <button type="button" style={controlStyle} onClick={logout}>{isFa ? 'خروج' : 'Sign out'}</button>
          </>
        ) : (
          <button type="button" style={controlStyle} onClick={() => { setMode('login'); setDialogOpen(true); }}>
            {isFa ? 'ورود / ثبت‌نام' : 'Sign in / Sign up'}
          </button>
        )}
      </div>

      {dialogOpen && !authenticated && (
        <div
          role="presentation"
          onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setDialogOpen(false); }}
          style={{ position: 'fixed', inset: 0, zIndex: 1201, background: 'rgba(0,0,0,.62)', display: 'grid', placeItems: 'center', padding: 20 }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="platform-auth-title"
            style={{ width: 'min(420px, 100%)', borderRadius: 14, padding: 24, background: 'var(--panel-bg, #20232b)', color: 'var(--text-primary, #f3f4f6)', boxShadow: '0 18px 60px rgba(0,0,0,.35)' }}
          >
            <h2 id="platform-auth-title" style={{ margin: '0 0 18px', fontSize: 20 }}>
              {mode === 'login'
                ? isFa ? 'ورود به AudioCode' : 'Sign in to AudioCode'
                : isFa ? 'ایجاد حساب AudioCode' : 'Create an AudioCode account'}
            </h2>
            <form onSubmit={submit}>
              <label htmlFor="platform-auth-email" style={{ display: 'block', marginBottom: 6 }}>{isFa ? 'ایمیل' : 'Email'}</label>
              <input
                id="platform-auth-email"
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                style={{ display: 'block', boxSizing: 'border-box', width: '100%', marginBottom: 14, padding: 10, borderRadius: 8, border: '1px solid #777', background: 'var(--input-bg, #111318)', color: 'inherit' }}
              />
              <label htmlFor="platform-auth-password" style={{ display: 'block', marginBottom: 6 }}>{isFa ? 'رمز عبور' : 'Password'}</label>
              <input
                id="platform-auth-password"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                required
                minLength={mode === 'register' ? 10 : 1}
                maxLength={1024}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                style={{ display: 'block', boxSizing: 'border-box', width: '100%', marginBottom: 14, padding: 10, borderRadius: 8, border: '1px solid #777', background: 'var(--input-bg, #111318)', color: 'inherit' }}
              />
              {snapshot.errorCode && (
                <p role="alert" style={{ color: '#ff9b9b', fontSize: 13 }}>{errorMessage(snapshot.errorCode, locale)}</p>
              )}
              <button type="submit" disabled={busy} style={{ ...controlStyle, width: '100%', opacity: busy ? 0.6 : 1 }}>
                {busy
                  ? isFa ? 'در حال ارسال…' : 'Submitting…'
                  : mode === 'login' ? isFa ? 'ورود' : 'Sign in' : isFa ? 'ثبت‌نام' : 'Sign up'}
              </button>
            </form>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginTop: 16, alignItems: 'center' }}>
              <button type="button" style={{ ...controlStyle, border: 0, background: 'transparent' }} disabled={busy} onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); }}>
                {mode === 'login'
                  ? isFa ? 'ایجاد حساب جدید' : 'Create an account'
                  : isFa ? 'قبلاً حساب دارم' : 'I already have an account'}
              </button>
              <button type="button" style={{ ...controlStyle, background: 'transparent' }} disabled={busy} onClick={() => setDialogOpen(false)}>{isFa ? 'بستن' : 'Close'}</button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
