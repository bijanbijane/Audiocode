import React from 'react';
import { X } from 'lucide-react';
import type { StudioToastItem } from '../hooks/useStudioToast';
import type { WorkflowLocale } from '../../workflow/StudioWorkflowController';

interface StudioToastProps {
  toast: StudioToastItem | null;
  locale: WorkflowLocale;
  onDismiss: () => void;
  onPauseChange: (paused: boolean) => void;
}

export const StudioToast: React.FC<StudioToastProps> = ({
  toast,
  locale,
  onDismiss,
  onPauseChange,
}) => {
  if (!toast) return null;
  const isFa = locale === 'fa';
  return (
    <div
      role="status"
      aria-live="polite"
      onMouseEnter={() => onPauseChange(true)}
      onMouseLeave={() => onPauseChange(false)}
      className="fixed bottom-16 inset-x-4 sm:inset-x-auto sm:end-5 z-40 max-w-md rounded-xl border border-[var(--avp-border-strong)] bg-[var(--avp-surface)]/95 backdrop-blur px-3.5 py-2.5 shadow-lg flex items-center gap-2.5 text-xs text-[var(--avp-text)]"
    >
      <span className="flex-1 leading-relaxed">{toast.message}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={isFa ? 'بستن پیام' : 'Dismiss notification'}
        className="p-1 rounded hover:bg-[var(--avp-surface-hover)] text-[var(--avp-text-secondary)]"
      >
        <X className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </div>
  );
};
