import React, { useEffect, useRef, useState } from 'react';
import { LogOut, UserCheck, UserRound } from 'lucide-react';
import { usePlatformAccount } from '../platform/PlatformAccountContext';

interface HeaderAccountControlProps {
  readonly locale: 'fa' | 'en';
  readonly variant?: 'header' | 'menuitem';
  readonly onActionComplete?: () => void;
}

export const HeaderAccountControl: React.FC<HeaderAccountControlProps> = ({
  locale,
  variant = 'header',
  onActionComplete,
}) => {
  const ctx = usePlatformAccount();
  const isFa = locale === 'fa';
  const [popoverOpen, setPopoverOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const isInitializing = ctx?.snapshot.status === 'initializing';
  const isAuthenticated = ctx?.snapshot.status === 'authenticated' && ctx.snapshot.session !== null;
  const session = ctx?.snapshot.session ?? null;
  const account = ctx?.account ?? null;

  useEffect(() => {
    if (!popoverOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopoverOpen(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [popoverOpen]);

  if (!ctx) return null;

  const accountShortLabel = account?.email
    ? account.email.split('@')[0]
    : session?.userId.slice(0, 10) ?? '';

  if (variant === 'menuitem') {
    if (isAuthenticated && session) {
      return (
        <div className="px-3 py-2 border-t border-[var(--avp-border-subtle)] space-y-1.5 text-xs">
          <div className="text-[11px] font-semibold text-[var(--avp-text-muted)]">
            {isFa ? 'حساب کاربری پلتفرم' : 'Platform Account'}
          </div>
          <div className="truncate font-medium text-[var(--avp-text)]" dir="ltr">
            {account?.email ?? session.userId}
          </div>
          <button
            type="button"
            role="menuitem"
            data-testid="mobile-menu-account-logout"
            onClick={() => {
              ctx.logout();
              onActionComplete?.();
            }}
            className="w-full px-2.5 py-1.5 rounded-md border border-[var(--avp-border)] text-start hover:bg-[var(--avp-hover)] flex items-center gap-2 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5 text-[var(--avp-danger)]" aria-hidden="true" />
            <span>{isFa ? 'خروج از این زبانه' : 'Sign out'}</span>
          </button>
        </div>
      );
    }

    return (
      <button
        type="button"
        role="menuitem"
        data-testid="mobile-menu-account-signin"
        onClick={() => {
          onActionComplete?.();
          ctx.openAuthDialog('login');
        }}
        className="w-full px-3 py-2 text-start hover:bg-[var(--avp-hover)] flex items-center justify-between gap-2 cursor-pointer border-t border-[var(--avp-border-subtle)]"
      >
        <span className="inline-flex items-center gap-2">
          <UserRound className="w-3.5 h-3.5 text-[var(--avp-accent-text)]" aria-hidden="true" />
          <span>{isFa ? 'ورود / حساب کاربری' : 'Sign in / Sign up'}</span>
        </span>
        <span className="text-[11px] text-[var(--avp-text-muted)]">
          {isFa ? 'اختیاری' : 'Optional'}
        </span>
      </button>
    );
  }

  return (
    <div ref={containerRef} className="relative inline-flex items-center shrink-0">
      <button
        type="button"
        data-testid="btn-header-account"
        disabled={isInitializing}
        aria-haspopup={isAuthenticated ? 'dialog' : 'dialog'}
        aria-expanded={isAuthenticated ? popoverOpen : ctx.authDialogOpen}
        aria-label={
          isAuthenticated
            ? isFa
              ? `حساب کاربری: ${account?.email ?? accountShortLabel}`
              : `Account: ${account?.email ?? accountShortLabel}`
            : isFa
              ? 'ورود یا ثبت‌نام (اختیاری — فضای کاری محلی فعال است)'
              : 'Sign in / Sign up (Optional — Local-first workspace)'
        }
        title={
          isAuthenticated
            ? account?.email ?? session?.userId
            : isFa
              ? 'حساب کاربری (ورود اختیاری است)'
              : 'Account (Sign-in optional)'
        }
        onClick={() => {
          if (isAuthenticated) {
            setPopoverOpen((v) => !v);
          } else {
            ctx.openAuthDialog('login');
          }
        }}
        className={`inline-flex items-center justify-center gap-1.5 h-11 min-w-[44px] sm:h-7 sm:min-w-0 lg:h-[26px] px-2 rounded-[var(--avp-radius-sm)] border transition-colors whitespace-nowrap shrink-0 cursor-pointer text-[11px] font-medium ${
          isAuthenticated
            ? 'border-[var(--avp-brand)]/35 bg-[var(--avp-brand-soft)] text-[var(--avp-accent-text)]'
            : 'border-[var(--avp-border)] bg-[var(--avp-surface)] text-[var(--avp-text-secondary)] hover:bg-[var(--avp-surface-hover)] hover:text-[var(--avp-text)]'
        }`}
      >
        {isAuthenticated ? (
          <UserCheck className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        ) : (
          <UserRound className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        )}
        <span className="hidden lg:inline max-w-[110px] truncate">
          {isInitializing
            ? isFa
              ? '...'
              : '...'
            : isAuthenticated
              ? accountShortLabel
              : isFa
                ? 'ورود'
                : 'Sign in'}
        </span>
      </button>

      {isAuthenticated && session && popoverOpen && (
        <section
          role="dialog"
          data-testid="header-account-popover"
          aria-label={isFa ? 'اطلاعات حساب کاربری' : 'Account details'}
          className="absolute top-full end-0 mt-1.5 w-72 rounded-xl border border-[var(--avp-border)] bg-[var(--avp-surface-floating)] p-4 text-[var(--avp-text)] shadow-[var(--avp-shadow-lg)] z-[var(--avp-z-popover)] space-y-3 text-xs"
        >
          <div className="space-y-1 pb-2.5 border-b border-[var(--avp-border-subtle)]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-[var(--avp-text-muted)]">
                {isFa ? 'حساب پلتفرم آواپرداز' : 'Platform Account'}
              </span>
              {account?.status && (
                <span className="text-[11px] font-mono text-[var(--avp-accent-text)]">
                  {account.status}
                </span>
              )}
            </div>
            <div className="font-semibold text-sm text-[var(--avp-text)] truncate" dir="ltr">
              {account?.email ?? session.userId}
            </div>
            <div className="text-[11px] font-mono text-[var(--avp-text-muted)] truncate" dir="ltr">
              {session.userId}
            </div>
          </div>

          <p className="text-[11px] text-[var(--avp-text-secondary)] leading-relaxed">
            {isFa
              ? 'نشست این زبانه تا انقضای توکن نگهداری می‌شود. پروژه‌های محلی بدون وابستگی به حساب ذخیره می‌شوند.'
              : 'Tab session remains active until token expiry. Local projects remain stored independently.'}
          </p>

          <a
            href="/account"
            data-testid="btn-account-dashboard"
            className="avp-btn avp-btn-outline w-full min-h-[38px]"
            onClick={() => setPopoverOpen(false)}
          >
            {isFa ? 'داشبورد حساب' : 'Account dashboard'}
          </a>

          <button
            type="button"
            data-testid="btn-account-logout"
            onClick={() => {
              setPopoverOpen(false);
              ctx.logout();
            }}
            className="avp-btn avp-btn-outline w-full min-h-[38px] text-[var(--avp-danger-text)] border-[var(--avp-danger)]/35 hover:bg-[var(--avp-danger-soft)]"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isFa ? 'خروج از این زبانه' : 'Sign out of this tab'}</span>
          </button>
        </section>
      )}
    </div>
  );
};
