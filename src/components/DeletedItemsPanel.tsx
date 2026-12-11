import React, { useMemo, useState } from 'react';
import { CheckCheck, RotateCcw, Trash2, X } from 'lucide-react';
import type { EngineIiiSoftDeleteOriginMap } from '../ai-engine/edit-decision';
import { softDeleteOriginKind } from '../ai-engine/edit-decision';
import type { PersianWordToken } from '../contracts/v1_2';
import type { WordDeletionDecision } from '../engine/word-deletion/WordDeletionTypes';
import { flicksToSeconds } from '../engine/timebase';
import { formatNumberForLocale, formatStudioTimecode } from '../utils/formatters';
import { AccessibleModal } from './AccessibleModal';

export interface DeletedItemsPanelProps {
  readonly locale: 'fa' | 'en';
  readonly persianDigits?: boolean;
  readonly timecodeFormat?: 'mm:ss.ms' | 'hh:mm:ss';
  readonly tokens: readonly PersianWordToken[];
  readonly decisions: readonly WordDeletionDecision[];
  readonly softDeleteOrigins?: EngineIiiSoftDeleteOriginMap;
  readonly onRestoreTokenIds: (tokenIds: readonly string[]) => void | Promise<void>;
  readonly onSeekSec?: (sec: number) => void;
}

function activeSoftDeletes(
  decisions: readonly WordDeletionDecision[],
): readonly WordDeletionDecision[] {
  return decisions.filter((d) => d.state === 'ACTIVE');
}

export const DeletedItemsPanel: React.FC<DeletedItemsPanelProps> = ({
  locale,
  persianDigits = false,
  timecodeFormat = 'mm:ss.ms',
  tokens,
  decisions,
  softDeleteOrigins = {},
  onRestoreTokenIds,
  onSeekSec,
}) => {
  const isFa = locale === 'fa';
  const active = useMemo(() => activeSoftDeletes(decisions), [decisions]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirmRestoreAll, setConfirmRestoreAll] = useState(false);

  const tokenById = useMemo(() => {
    const map = new Map<string, PersianWordToken>();
    for (const t of tokens) map.set(t.id, t);
    return map;
  }, [tokens]);

  const toggle = (tokenId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(tokenId)) next.delete(tokenId);
      else next.add(tokenId);
      return next;
    });
  };

  const selectAll = () => {
    setSelectedIds(new Set(active.map((d) => d.originalTokenId)));
  };

  const deselectAll = () => setSelectedIds(new Set());

  const restoreSelected = () => {
    const ids =
      selectedIds.size > 0
        ? Array.from(selectedIds)
        : active.map((d) => d.originalTokenId);
    if (ids.length === 0) return;
    void onRestoreTokenIds(ids);
    setSelectedIds(new Set());
  };

  if (active.length === 0) {
    return (
      <section
        data-testid="deleted-items-panel"
        aria-label={isFa ? 'موارد حذف‌شده رونویسی' : 'Deleted transcript items'}
        className="rounded-lg border border-[var(--avp-border-subtle)] bg-[var(--avp-surface-secondary)]/40 p-2.5"
      >
        <p className="text-[11.5px] text-[var(--avp-text-muted)] text-center py-2">
          {isFa
            ? 'هیچ واژهٔ علامت‌حذف‌شده‌ای در رونویسی نیست. حذف‌های متنی اینجا برای بازگردانی نمایش داده می‌شوند.'
            : 'No soft-deleted transcript words. Text deletions appear here for restoration.'}
        </p>
      </section>
    );
  }

  return (
    <section
      data-testid="deleted-items-panel"
      aria-label={isFa ? 'موارد حذف‌شده رونویسی' : 'Deleted transcript items'}
      className="rounded-lg border border-[var(--avp-border)] bg-[var(--avp-surface-secondary)]/55 p-2.5 space-y-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <Trash2 className="w-3.5 h-3.5 text-[var(--avp-warning-text)] shrink-0" aria-hidden="true" />
          <h3 className="text-[12px] font-semibold text-[var(--avp-text)] truncate">
            {isFa ? 'حذف‌شده‌های رونویسی' : 'Deleted transcript items'}
          </h3>
          <span className="text-[11px] font-mono tabular-nums text-[var(--avp-text-secondary)]">
            ({formatNumberForLocale(active.length, { persianDigits })})
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            data-testid="btn-deleted-select-all"
            onClick={selectAll}
            className="avp-btn avp-btn-sm avp-btn-ghost min-h-[32px] sm:min-h-[24px] px-1.5 text-[11px]"
          >
            <CheckCheck className="w-3 h-3" aria-hidden="true" />
            <span>{isFa ? 'انتخاب همه' : 'Select all'}</span>
          </button>
          <button
            type="button"
            data-testid="btn-deleted-deselect-all"
            onClick={deselectAll}
            className="avp-btn avp-btn-sm avp-btn-ghost min-h-[32px] sm:min-h-[24px] px-1.5 text-[11px]"
          >
            <X className="w-3 h-3" aria-hidden="true" />
            <span>{isFa ? 'لغو انتخاب' : 'Deselect'}</span>
          </button>
          <button
            type="button"
            data-testid="btn-restore-selected-deleted"
            onClick={restoreSelected}
            disabled={active.length === 0}
            className="avp-btn avp-btn-sm avp-btn-tonal min-h-[32px] sm:min-h-[24px] px-1.5 text-[11px]"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            <span>
              {selectedIds.size > 0
                ? isFa
                  ? `بازگردانی (${formatNumberForLocale(selectedIds.size, { persianDigits })})`
                  : `Restore (${selectedIds.size})`
                : isFa
                  ? 'بازگردانی انتخاب/همه'
                  : 'Restore selected/all'}
            </span>
          </button>
          <button
            type="button"
            data-testid="btn-restore-all-deleted"
            onClick={() => setConfirmRestoreAll(true)}
            className="avp-btn avp-btn-sm avp-btn-secondary min-h-[32px] sm:min-h-[24px] px-1.5 text-[11px]"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            <span>{isFa ? 'بازگردانی کامل' : 'Restore all'}</span>
          </button>
        </div>
      </div>

      <ul className="space-y-1 max-h-[180px] overflow-y-auto" role="list">
        {active.map((decision) => {
          const tok = tokenById.get(decision.originalTokenId);
          const label = tok?.displayText ?? decision.originalTokenId;
          const startSec = tok
            ? flicksToSeconds(tok.range.startFlicks)
            : flicksToSeconds(decision.sourceRange.startFlicks);
          const checked = selectedIds.has(decision.originalTokenId);
          return (
            <li
              key={decision.decisionId}
              data-testid={`deleted-item-${decision.originalTokenId}`}
              className="flex flex-wrap items-center gap-2 rounded-md border border-[var(--avp-border-subtle)] bg-[var(--avp-surface)] px-2 py-1.5 text-[11.5px]"
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => toggle(decision.originalTokenId)}
                aria-label={isFa ? `انتخاب ${label}` : `Select ${label}`}
                className="accent-[var(--avp-accent)]"
              />
              <span className="font-semibold text-[var(--avp-text)] line-through opacity-80">
                {label}
              </span>
              <span
                data-testid={`deleted-origin-${decision.originalTokenId}`}
                className="text-[10px] uppercase tracking-wide text-[var(--avp-text-muted)]"
              >
                {softDeleteOriginKind(softDeleteOrigins, decision.originalTokenId) ===
                'ENGINE_III_EDL'
                  ? isFa
                    ? 'از EDL'
                    : 'From EDL'
                  : isFa
                    ? 'دستی'
                    : 'Manual'}
              </span>
              <button
                type="button"
                dir="ltr"
                className="font-mono tabular-nums text-[var(--avp-warning-text)] hover:underline ms-auto"
                onClick={() => onSeekSec?.(startSec)}
              >
                {formatStudioTimecode(startSec, timecodeFormat, persianDigits)}
              </button>
              <button
                type="button"
                data-testid={`btn-restore-deleted-${decision.originalTokenId}`}
                onClick={() => void onRestoreTokenIds([decision.originalTokenId])}
                className="avp-btn avp-btn-sm avp-btn-ghost min-h-[28px] px-1.5 text-[11px]"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                <span>{isFa ? 'بازگردانی' : 'Restore'}</span>
              </button>
            </li>
          );
        })}
      </ul>

      <p className="text-[11px] text-[var(--avp-text-muted)] leading-relaxed">
        {isFa
          ? 'بازگردانی واژه را به همان جایگاه زمانی برمی‌گرداند و پیشنهادهای EDL مرتبط را دوباره به بازبینی می‌فرستد؛ صوت منبع دست‌نخورده می‌ماند مگر برش جداگانه اعمال کرده باشید.'
          : 'Restore returns each word in place and reopens linked EDL proposals for review. Source audio stays untouched unless you applied a separate audio cut.'}
      </p>

      <AccessibleModal
        isOpen={confirmRestoreAll}
        onClose={() => setConfirmRestoreAll(false)}
        labelledBy="restore-all-deleted-title"
        dir={isFa ? 'rtl' : 'ltr'}
        dataTestId="confirm-restore-all-deleted-modal"
      >
        <div className="bg-[var(--avp-surface)] rounded-xl border border-[var(--avp-border)] shadow-xl max-w-md w-[min(92vw,28rem)] overflow-hidden">
          <div className="px-5 py-4 border-b border-[var(--avp-border)]">
            <h3 id="restore-all-deleted-title" className="text-sm font-bold text-[var(--avp-text)]">
              {isFa ? 'بازگردانی کامل موارد حذف‌شده' : 'Restore all deleted items'}
            </h3>
            <p className="mt-1.5 text-[12px] text-[var(--avp-text-secondary)] leading-relaxed">
              {isFa
                ? `${formatNumberForLocale(active.length, { persianDigits })} واژهٔ علامت‌حذف‌شده به جایگاه اصلی در رونویسی بازمی‌گردند.`
                : `${active.length} soft-deleted word(s) will return to their original transcript positions.`}
            </p>
          </div>
          <div className="px-5 py-3 flex justify-end gap-2">
            <button
              type="button"
              className="avp-btn avp-btn-outline"
              onClick={() => setConfirmRestoreAll(false)}
            >
              {isFa ? 'انصراف' : 'Cancel'}
            </button>
            <button
              type="button"
              data-testid="btn-confirm-restore-all-deleted"
              className="avp-btn avp-btn-primary"
              onClick={() => {
                void onRestoreTokenIds(active.map((d) => d.originalTokenId));
                setConfirmRestoreAll(false);
                setSelectedIds(new Set());
              }}
            >
              {isFa ? 'تأیید بازگردانی کامل' : 'Confirm restore all'}
            </button>
          </div>
        </div>
      </AccessibleModal>
    </section>
  );
};
