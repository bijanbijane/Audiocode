import React, { useEffect, useState } from 'react';

interface PlatformAccountInfo {
  readonly email?: string;
  readonly displayName?: string;
  readonly role?: string;
}

export interface PlatformAccountMenuProps {
  readonly locale?: 'fa' | 'en';
}

export const PlatformAccountMenu: React.FC<PlatformAccountMenuProps> = ({ locale = 'fa' }) => {
  const [account, setAccount] = useState<PlatformAccountInfo | null>(null);

  useEffect(() => {
    const platformApiEnabled =
      Boolean(import.meta.env.VITE_PLATFORM_API_URL) ||
      import.meta.env.VITE_PLATFORM_API_ENABLED === 'true';
    if (!platformApiEnabled) return;

    let active = true;
    const controller = new AbortController();

    fetch('/platform-api/api/v1/auth/me', {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!active || !res.ok) return;
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (!ct.includes('application/json')) return;
        const data = (await res.json()) as { user?: PlatformAccountInfo; authenticated?: boolean };
        if (active && data?.user) {
          setAccount(data.user);
        }
      })
      .catch(() => {
        // Silent in standalone local mode where platform-api proxy is absent
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  if (!account) {
    return null;
  }

  return (
    <div
      data-testid="platform-account-menu"
      className="flex items-center justify-between px-4 py-1.5 text-xs bg-[var(--avp-surface)] border-b border-[var(--avp-border)] text-[var(--avp-text-muted)]"
    >
      <span>{account.displayName || account.email}</span>
      <span>{locale === 'fa' ? 'حساب پلتفرم' : 'Platform Account'}</span>
    </div>
  );
};
