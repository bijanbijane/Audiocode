import React, { useEffect, useState } from 'react';
import { Download, WifiOff } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const install = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    setDeferredPrompt(null);
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    install,
  };
}

export const OfflineIndicator: React.FC<{ locale?: 'fa' | 'en'; inline?: boolean }> = ({
  locale = 'fa',
  inline = false,
}) => {
  const [offline, setOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => setOffline(false);
    const onOffline = () => setOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  if (!offline) return null;
  const isFa = locale === 'fa';
  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] text-[var(--avp-warning-text)] font-medium ${
        inline ? '' : 'px-2 py-0.5 rounded bg-[var(--avp-surface)] border border-[var(--avp-border)]'
      }`}
    >
      <WifiOff className="w-3 h-3" aria-hidden="true" />
      <span>{isFa ? 'آفلاین' : 'Offline'}</span>
    </span>
  );
};

export const PWAInstallButton: React.FC<{
  locale?: 'fa' | 'en';
  isInstallable?: boolean;
  onInstall?: () => void;
  compact?: boolean;
}> = ({ locale = 'fa', isInstallable, onInstall, compact = false }) => {
  const hook = usePWAInstall();
  const canInstall = isInstallable ?? hook.isInstallable;
  const trigger = onInstall ?? hook.install;
  if (!canInstall) return null;
  const isFa = locale === 'fa';
  return (
    <button
      type="button"
      onClick={() => void trigger()}
      className={`avp-btn avp-btn-sm avp-btn-outline text-[11px] ${compact ? 'px-2 py-1' : ''}`}
    >
      <Download className="w-3 h-3" aria-hidden="true" />
      {!compact && <span>{isFa ? 'نصب برنامه' : 'Install App'}</span>}
    </button>
  );
};
