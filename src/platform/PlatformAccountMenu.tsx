import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LogIn, LogOut, UserRound, X } from 'lucide-react';
import { PlatformApiClient, PlatformApiHttpError } from './PlatformApiClient';
import type { PlatformApiAccount, PlatformApiUserSession } from './PlatformApiClient';
import { getPlatformSessionExpiryMs, PlatformSessionStore } from './PlatformSessionStore';

interface PlatformAccountMenuProps {
  readonly locale: 'fa' | 'en';
}

export const PlatformAccountMenu: React.FC<PlatformAccountMenuProps> = ({ locale }) => {
  const isFa = locale === 'fa';
  const storeRef = useRef<PlatformSessionStore | null>(null);
  if (!storeRef.current) storeRef.current = new PlatformSessionStore();
  const store = storeRef.current;

  const [session, setSession] = useState<PlatformApiUserSession | null>(() => store.load());
  const [account, setAccount] = useState<PlatformApiAccount | null>(null);
  const [accountLoading, setAccountLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const clearSession = useCallback(() => {
    store.clear();
    setSession(null);
    setAccount(null);
  }, [store]);

  const onUnauthorized = useCallback(() => {
    clearSession();
    setError(isFa ? 'نشست منقضی یا نامعتبر است. دوباره وارد شوید.' : 'Your session expired or is no longer valid. Sign in again.');
  }, [clearSession, isFa]);

  const client = useMemo(() => new PlatformApiClient({ onUnauthorized }), [onUnauthorized]);

  useEffect(() => {
    if (!session) {
      setAccount(null);
      return;
    }
    let active = true;
    setAccountLoading(true);
    setError('');
    client.getCurrentAccount(session.accessToken).then((result) => {
      if (active) {
        setAccountLoading(false);
        if (result.userId !== session.userId) {
          onUnauthorized();
          return;
        }
        setAccount(result);
      }
    }).catch((cause: unknown) => {
      if (!active) return;
      setAccountLoading(false);
      if (cause instanceof PlatformApiHttpError && cause.status === 401) {
        onUnauthorized();
        return;
      }
      setError(cause instanceof Error ? cause.message : 'PLATFORM_ACCOUNT_LOOKUP_FAILED');
    });
    return () => { active = false; };
  }, [client, onUnauthorized, session]);

  useEffect(() => {
    if (!session) return;
    const expiryMs = getPlatformSessionExpiryMs(session.accessToken);
    if (expiryMs === null) {
      onUnauthorized();
      return;
    }
    const timeout = window.setTimeout(onUnauthorized, Math.max(0, expiryMs - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [onUnauthorized, session]);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const next = mode === 'register'
        ? await client.register(email, password)
        : await client.login(email, password);
      const persisted = store.save(next);
      setSession(next);
      setAccount(null);
      setPassword('');
      setNotice(persisted
        ? (isFa ? 'ورود موفق بود.' : 'Signed in successfully.')
        : (isFa ? 'ورود موفق بود؛ ذخیره نشست در این زبانه در دسترس نیست.' : 'Signed in, but tab session persistence is unavailable.'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'PLATFORM_AUTHENTICATION_FAILED');
    } finally {
      setBusy(false);
    }
  };

  const logout = () => {
    clearSession();
    setPassword('');
    setNotice(isFa
      ? 'از این زبانه خارج شدید. توکن بی‌حالت صادرشده ممکن است تا زمان انقضای خود (حداکثر یک ساعت) معتبر بماند.'
      : 'Signed out of this tab. The stateless access token may remain valid until expiry (up to one hour).');
    setError('');
  };

  return (
    <div className="fixed bottom-20 end-4 z-[90]" dir={isFa ? 'rtl' : 'ltr'}>
      <button
        type="button"
        data-testid="platform-account-toggle"
        aria-expanded={open}
        aria-controls="platform-account-panel"
        onClick={() => setOpen((value) => !value)}
        className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[var(--avp-border)] bg-[var(--avp-surface-floating)] px-3 text-xs font-semibold text-[var(--avp-text)] shadow-[var(--avp-shadow-md)] hover:bg-[var(--avp-surface-hover)]"
      >
        <UserRound className="h-4 w-4" aria-hidden="true" />
        <span>{account?.email ?? (isFa ? 'حساب کاربری' : 'Account')}</span>
      </button>

      {open && (
        <section
          id="platform-account-panel"
          data-testid="platform-account-panel"
          aria-label={isFa ? 'حساب کاربری AudioCode' : 'AudioCode account'}
          className="absolute bottom-12 end-0 w-[min(21rem,calc(100vw-2rem))] rounded-2xl border border-[var(--avp-border)] bg-[var(--avp-surface-floating)] p-4 text-[var(--avp-text)] shadow-[var(--avp-shadow-lg)]"
        >
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">{isFa ? 'حساب کاربری' : 'Account'}</h2>
            <button type="button" aria-label={isFa ? 'بستن' : 'Close'} onClick={() => setOpen(false)} className="rounded-md p-1 text-[var(--avp-text-muted)] hover:bg-[var(--avp-surface-hover)]">
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {account ? (
            <div className="space-y-3 text-xs">
              <div className="rounded-lg border border-[var(--avp-border)] bg-[var(--avp-surface-secondary)] p-3">
                <div className="font-semibold">{account.email}</div>
                <div className="mt-1 break-all text-[var(--avp-text-muted)]">{account.userId}</div>
                <div className="mt-2 inline-flex rounded-full border border-[var(--avp-border)] px-2 py-0.5 text-[var(--avp-text-secondary)]">
                  {account.status}
                </div>
              </div>
              <p className="text-[var(--avp-text-muted)]">
                {isFa ? 'نشست این زبانه تا انقضای توکن نگهداری می‌شود.' : 'This tab keeps the session until the access token expires.'}
              </p>
              <button type="button" onClick={logout} className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border border-[var(--avp-border)] px-3 text-xs font-semibold hover:bg-[var(--avp-surface-hover)]">
                <LogOut className="h-4 w-4" aria-hidden="true" />
                {isFa ? 'خروج از این زبانه' : 'Sign out of this tab'}
              </button>
            </div>
          ) : session && accountLoading ? (
            <p role="status" className="py-4 text-center text-xs text-[var(--avp-text-muted)]">
              {isFa ? 'در حال دریافت اطلاعات حساب...' : 'Loading account details...'}
            </p>
          ) : (
            <form className="space-y-3" onSubmit={(event) => void submit(event)}>
              {notice && <p role="status" className="rounded-lg border border-[var(--avp-border)] bg-[var(--avp-surface-secondary)] p-2 text-xs text-[var(--avp-text-secondary)]">{notice}</p>}
              <p className="text-xs text-[var(--avp-text-muted)]">
                {isFa ? 'برای ورود به سرویس‌های حساب کاربری AudioCode وارد شوید.' : 'Sign in to access AudioCode account services.'}
              </p>
              <label className="block space-y-1 text-xs">
                <span>{isFa ? 'ایمیل' : 'Email'}</span>
                <input
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={254}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className="min-h-10 w-full rounded-lg border border-[var(--avp-border)] bg-[var(--avp-surface)] px-3 text-sm text-[var(--avp-text)] outline-none focus:border-[var(--avp-accent)]"
                />
              </label>
              <label className="block space-y-1 text-xs">
                <span>{isFa ? 'رمز عبور' : 'Password'}</span>
                <input
                  type="password"
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  required
                  minLength={mode === 'register' ? 10 : 1}
                  maxLength={1024}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="min-h-10 w-full rounded-lg border border-[var(--avp-border)] bg-[var(--avp-surface)] px-3 text-sm text-[var(--avp-text)] outline-none focus:border-[var(--avp-accent)]"
                />
              </label>
              {error && <p role="alert" className="rounded-lg border border-[var(--avp-danger)]/40 bg-[var(--avp-danger-soft)] p-2 text-xs text-[var(--avp-danger-text)]">{error}</p>}
              {notice && <p role="status" className="rounded-lg border border-[var(--avp-border)] bg-[var(--avp-surface-secondary)] p-2 text-xs text-[var(--avp-text-secondary)]">{notice}</p>}
              <button type="submit" disabled={busy} className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-[var(--avp-brand-solid)] px-3 text-xs font-semibold text-[var(--avp-on-brand)] disabled:opacity-50">
                <LogIn className="h-4 w-4" aria-hidden="true" />
                {busy
                  ? (isFa ? 'در حال پردازش...' : 'Working...')
                  : mode === 'register'
                    ? (isFa ? 'ایجاد حساب' : 'Create account')
                    : (isFa ? 'ورود' : 'Sign in')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setMode((value) => value === 'login' ? 'register' : 'login');
                  setError('');
                }}
                className="min-h-9 w-full rounded-lg px-3 text-xs font-medium text-[var(--avp-accent-text)] hover:bg-[var(--avp-surface-hover)]"
              >
                {mode === 'login'
                  ? (isFa ? 'حساب ندارید؟ ثبت‌نام کنید' : 'Need an account? Register')
                  : (isFa ? 'حساب دارید؟ وارد شوید' : 'Already registered? Sign in')}
              </button>
            </form>
          )}
          {error && account && <p role="alert" className="mt-2 text-xs text-[var(--avp-danger-text)]">{error}</p>}
          {notice && account && <p role="status" className="mt-2 text-xs text-[var(--avp-text-muted)]">{notice}</p>}
        </section>
      )}
    </div>
  );
};
