import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Info, LogIn, ShieldCheck, X } from 'lucide-react';
import {
  PlatformApiClient,
  PlatformApiHttpError,
  type PlatformApiAccount,
} from './PlatformApiClient';
import {
  PlatformAuthSessionManager,
  type PlatformAuthSnapshot,
} from './PlatformAuthSession';
import { getPlatformSessionExpiryMs } from './PlatformSessionStore';
import { AccessibleModal } from '../components/AccessibleModal';

export type PlatformAuthDialogMode = 'login' | 'register';

export interface PlatformAccountContextValue {
  readonly snapshot: PlatformAuthSnapshot;
  readonly account: PlatformApiAccount | null;
  readonly accountLoading: boolean;
  readonly accountNotice: string;
  readonly accountError: string;
  readonly authDialogOpen: boolean;
  readonly authMode: PlatformAuthDialogMode;
  openAuthDialog: (mode?: PlatformAuthDialogMode) => void;
  closeAuthDialog: () => void;
  setAuthMode: (mode: PlatformAuthDialogMode) => void;
  logout: () => Promise<void>;
  clearNotice: () => void;
}

const initialSnapshot: PlatformAuthSnapshot = {
  status: 'initializing',
  session: null,
  errorCode: null,
};

const PlatformAccountContext = createContext<PlatformAccountContextValue | null>(null);

export function formatPlatformAuthError(code: string | null, locale: 'fa' | 'en'): string {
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
  const persianMessages: Record<string, string> = {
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
  return persianMessages[code] ?? 'ورود یا ثبت‌نام انجام نشد. وضعیت سرویس را بررسی کنید.';
}

export const PlatformAccountProvider: React.FC<{ readonly children: React.ReactNode }> = ({
  children,
}) => {
  const [locale, setLocale] = useState<'fa' | 'en'>(() =>
    typeof document !== 'undefined' && document.documentElement.lang.toLowerCase().startsWith('en')
      ? 'en'
      : 'fa',
  );
  const isFa = locale === 'fa';

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const syncLocale = () => {
      setLocale(document.documentElement.lang.toLowerCase().startsWith('en') ? 'en' : 'fa');
    };
    syncLocale();
    const observer = new MutationObserver(syncLocale);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    return () => observer.disconnect();
  }, []);

  const managerRef = useRef<PlatformAuthSessionManager | null>(null);
  const [snapshot, setSnapshot] = useState<PlatformAuthSnapshot>(initialSnapshot);
  const [account, setAccount] = useState<PlatformApiAccount | null>(null);
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountError, setAccountError] = useState('');
  const [accountNotice, setAccountNotice] = useState('');

  const [authDialogOpen, setAuthDialogOpen] = useState(false);
  const [authMode, setAuthMode] = useState<PlatformAuthDialogMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const emailInputRef = useRef<HTMLInputElement | null>(null);

  const client = useMemo(
    () =>
      new PlatformApiClient({
        onUnauthorized: () => {
          void managerRef.current?.logout();
          setAccount(null);
          setAccountError(
            isFa
              ? 'نشست منقضی یا نامعتبر است. دوباره وارد شوید.'
              : 'Your session expired or is no longer valid. Sign in again.',
          );
        },
      }),
    [isFa],
  );

  if (!managerRef.current) {
    managerRef.current = new PlatformAuthSessionManager(client);
  }
  const manager = managerRef.current;

  useEffect(() => {
    const unsubscribe = manager.subscribe(setSnapshot);
    manager.initialize();
    return unsubscribe;
  }, [manager]);

  const activeSession = snapshot.status === 'authenticated' ? snapshot.session : null;

  useEffect(() => {
    if (!activeSession) {
      setAccount(null);
      setAccountLoading(false);
      return;
    }

    let cancelled = false;
    setAccountLoading(true);
    setAccountError('');

    client
      .getCurrentAccount(activeSession.accessToken)
      .then((result) => {
        if (cancelled) return;
        setAccountLoading(false);
        if (result.userId !== activeSession.userId) {
          void manager.logout();
          setAccount(null);
          return;
        }
        setAccount(result);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setAccountLoading(false);
        if (cause instanceof PlatformApiHttpError && cause.status === 401) {
          void manager.logout();
          setAccount(null);
          return;
        }
        setAccountError(cause instanceof Error ? cause.message : 'PLATFORM_ACCOUNT_LOOKUP_FAILED');
      });

    return () => {
      cancelled = true;
    };
  }, [activeSession, client, manager]);

  useEffect(() => {
    if (!activeSession) return;
    const expiryMs = getPlatformSessionExpiryMs(activeSession.accessToken);
    if (expiryMs === null) return;
    const delayMs = Math.max(0, expiryMs - Date.now());
    const timeout = window.setTimeout(() => {
      void manager.logout();
      setAccount(null);
      setAccountError(
        isFa
          ? 'نشست منقضی شد. در صورت نیاز دوباره وارد شوید.'
          : 'Your session expired. Sign in again when needed.',
      );
    }, delayMs);
    return () => window.clearTimeout(timeout);
  }, [activeSession, isFa, manager]);

  const openAuthDialog = useCallback((mode: PlatformAuthDialogMode = 'login') => {
    setAuthMode(mode);
    setAccountError('');
    setAccountNotice('');
    setAuthDialogOpen(true);
  }, []);

  const closeAuthDialog = useCallback(() => {
    if (busy) return;
    setAuthDialogOpen(false);
  }, [busy]);

  const logout = useCallback(async () => {
    const result = await manager.logout();
    setAccount(null);
    setPassword('');
    if (result.errorCode && !result.revoked) {
      setAccountError(
        isFa
          ? 'خروج از سرور ناموفق بود؛ نشست محلی پاک شد.'
          : 'Server logout failed; local session was cleared.',
      );
      setAccountNotice('');
      return;
    }
    setAccountError('');
    setAccountNotice(
      isFa
        ? 'از این زبانه خارج شدید. فایل‌ها و پروژه‌های محلی همچنان در دسترس هستند.'
        : 'Signed out of this tab. All local projects and editing tools remain available.',
    );
  }, [isFa, manager]);

  const clearNotice = useCallback(() => {
    setAccountNotice('');
    setAccountError('');
  }, []);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setAccountError('');
    setAccountNotice('');
    try {
      if (authMode === 'register') {
        await manager.register(email, password);
      } else {
        await manager.login(email, password);
      }
      setPassword('');
      setAuthDialogOpen(false);
      setAccountNotice(isFa ? 'ورود با موفقیت انجام شد.' : 'Signed in successfully.');
    } catch {
      // Safe errorCode published via snapshot
    } finally {
      setBusy(false);
    }
  };

  const contextValue = useMemo<PlatformAccountContextValue>(
    () => ({
      snapshot,
      account,
      accountLoading,
      accountNotice,
      accountError,
      authDialogOpen,
      authMode,
      openAuthDialog,
      closeAuthDialog,
      setAuthMode,
      logout,
      clearNotice,
    }),
    [
      account,
      accountError,
      accountLoading,
      accountNotice,
      authDialogOpen,
      authMode,
      clearNotice,
      closeAuthDialog,
      logout,
      openAuthDialog,
      snapshot,
    ],
  );

  const authErrorText = formatPlatformAuthError(snapshot.errorCode, locale) || accountError;

  return (
    <PlatformAccountContext.Provider value={contextValue}>
      {children}

      <AccessibleModal
        isOpen={authDialogOpen && snapshot.status !== 'authenticated'}
        onClose={closeAuthDialog}
        disableEscape={busy}
        closeOnBackdropClick={!busy}
        dir={isFa ? 'rtl' : 'ltr'}
        labelledBy="platform-auth-modal-title"
        dataTestId="platform-auth-modal"
        initialFocusRef={emailInputRef}
        panelClassName="w-full max-w-md rounded-2xl border border-[var(--avp-border)] bg-[var(--avp-surface-floating)] text-[var(--avp-text)] shadow-[var(--avp-shadow-lg)] overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[var(--avp-border)] bg-[var(--avp-surface-shell)]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[var(--avp-brand-soft)] text-[var(--avp-accent-text)] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 id="platform-auth-modal-title" className="text-sm font-bold text-[var(--avp-text)]">
                {authMode === 'login'
                  ? isFa
                    ? 'ورود به حساب پلتفرم آواپرداز'
                    : 'Sign in to Avapardaz Platform'
                  : isFa
                    ? 'ایجاد حساب پلتفرم آواپرداز'
                    : 'Create an Avapardaz Account'}
              </h2>
              <p className="text-[11px] text-[var(--avp-text-muted)]">
                {isFa ? 'اختیاری — ویژه خدمات ابری و همگام‌سازی' : 'Optional — for cloud & platform services'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={closeAuthDialog}
            disabled={busy}
            aria-label={isFa ? 'بستن پنجره حساب کاربری' : 'Close account dialog'}
            className="avp-btn-icon avp-touch-icon"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Local-First Optional Disclosure (DES-018) */}
          <div
            data-testid="auth-local-first-disclosure"
            className="flex items-start gap-2.5 rounded-xl bg-[var(--avp-bg-subtle)] border border-[var(--avp-border-subtle)] px-3.5 py-2.5 text-xs text-[var(--avp-text-secondary)] leading-relaxed"
          >
            <Info className="w-4 h-4 text-[var(--avp-accent-text)] shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              {isFa
                ? 'فضای کاری آواپرداز به‌صورت محلی کار می‌کند؛ همه قابلیت‌های تدوین صوت، تبدیل گفتار به متن محلی و خروجی گرفتن بدون نیاز به ورود فعال هستند.'
                : 'Local-First Workspace: Editing, local transcription, and non-destructive export work completely without signing in.'}
            </span>
          </div>

          <form className="space-y-3.5" onSubmit={(event) => void handleSubmit(event)}>
            <div className="space-y-1.5">
              <label htmlFor="platform-auth-email" className="block text-xs font-semibold text-[var(--avp-text)]">
                {isFa ? 'ایمیل' : 'Email'}
              </label>
              <input
                ref={emailInputRef}
                id="platform-auth-email"
                data-testid="platform-auth-email"
                type="email"
                dir="ltr"
                autoComplete="email"
                required
                maxLength={254}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="name@example.com"
                className="avp-input w-full min-h-[44px] sm:min-h-[38px] text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="platform-auth-password" className="block text-xs font-semibold text-[var(--avp-text)]">
                {isFa ? 'رمز عبور' : 'Password'}
              </label>
              <input
                id="platform-auth-password"
                data-testid="platform-auth-password"
                type="password"
                dir="ltr"
                autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                required
                minLength={authMode === 'register' ? 10 : 1}
                maxLength={1024}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={authMode === 'register' ? (isFa ? 'حداقل ۱۰ نویسه' : 'At least 10 characters') : (isFa ? 'رمز عبور حساب' : 'Account password')}
                className="avp-input w-full min-h-[44px] sm:min-h-[38px] text-sm"
              />
            </div>

            {authErrorText && (
              <p
                role="alert"
                data-testid="platform-auth-error"
                className="rounded-lg border border-[var(--avp-danger)]/40 bg-[var(--avp-danger-soft)] px-3 py-2 text-xs text-[var(--avp-danger-text)]"
              >
                {authErrorText}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              data-testid="btn-platform-auth-submit"
              className="avp-btn avp-btn-lg avp-btn-primary w-full min-h-[44px]"
            >
              <LogIn className="w-4 h-4" aria-hidden="true" />
              <span>
                {busy
                  ? isFa
                    ? 'در حال ارسال…'
                    : 'Submitting…'
                  : authMode === 'register'
                    ? isFa
                      ? 'ایجاد حساب'
                      : 'Create account'
                    : isFa
                      ? 'ورود'
                      : 'Sign in'}
              </span>
            </button>
          </form>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--avp-border-subtle)] text-xs">
            <button
              type="button"
              disabled={busy}
              data-testid="btn-platform-auth-switch-mode"
              onClick={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}
              className="avp-btn avp-btn-sm avp-btn-ghost text-[var(--avp-accent-text)] font-semibold"
            >
              {authMode === 'login'
                ? isFa
                  ? 'حساب ندارید؟ ثبت‌نام کنید'
                  : 'Create an account'
                : isFa
                  ? 'قبلاً حساب دارید؟ وارد شوید'
                  : 'I already have an account'}
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={closeAuthDialog}
              className="avp-btn avp-btn-sm avp-btn-outline"
            >
              {isFa ? 'انصراف' : 'Cancel'}
            </button>
          </div>
        </div>
      </AccessibleModal>
    </PlatformAccountContext.Provider>
  );
};

export function usePlatformAccount(): PlatformAccountContextValue | null {
  return useContext(PlatformAccountContext);
}
