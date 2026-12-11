import React, { useEffect, useState } from 'react';
import {
  Edit3,
  Gauge,
  GitMerge,
  Maximize2,
  Play,
  Plus,
  RotateCcw,
  Scissors,
  ShieldAlert,
  Split,
  Trash2,
  VolumeX,
  X,
} from 'lucide-react';
import { AccessibleModal } from './AccessibleModal';
import type {
  FlickRange,
  PersianWordToken,
  RecommendationActionMode,
  Track,
} from '../contracts/v1_2';
import type { AudioRedactionMaskMode } from '../../packages/audio-runtime';
import { secondsToFlicks } from '../engine/timebase';
import { computeMultiWordCutRange, determineSyncSafeEditMode } from '../engine/timeline';
import { resolveSelectionAudioRange } from '../utils/transcriptSync';
import { formatNumberForLocale } from '../utils/formatters';
import { resolveUnifiedSelectionBarModel } from '../studio/layoutUtils';
import type { WaveformSelectionState } from './AuditionTransportBar';

export interface UnifiedSelectionActionBarProps {
  isFa: boolean;
  persianDigits: boolean;
  tokens: PersianWordToken[];
  tracks: Track[];
  pcmSources?: Record<string, Float32Array>;
  sampleRate?: number;
  totalDurationSec: number;
  selectedTokenIds: string[];
  selection: WaveformSelectionState | null;
  wordInteractionMode?: 'NAVIGATION' | 'EDIT';
  deletedWordTokenIds?: readonly string[];
  editingTokenId: string | null;
  onStartEditSingleWord: (tokenId: string, initialText: string) => void;
  onSaveSingleWordEdit: (tokenId: string, nextText: string) => void;
  onCancelSingleWordEdit: () => void;
  onPlaySelectionRange?: (sel: WaveformSelectionState) => void;
  onZoomToSelection: (startSec: number, endSec: number) => void;
  onCutSelectedWords: (
    selectedTokenIds: string[],
    explicitMode?: RecommendationActionMode,
  ) => boolean | void;
  onCutWaveformRange?: (
    range: FlickRange,
    targetTrackId: string,
    mode: RecommendationActionMode,
    scope?: 'track' | 'all',
  ) => boolean | void;
  onDeleteSelectedWords?: (tokenIds: readonly string[]) => boolean | void | Promise<boolean | void>;
  onRestoreWord?: (tokenId: string) => boolean | void | Promise<boolean | void>;
  onRedactSelectedWords?: (
    selectedTokenIds: string[],
    mode: AudioRedactionMaskMode,
  ) => boolean | void;
  onWsolaTimeStretchSelectedWords?: (
    selectedTokenIds: string[],
    tempoRatio: number,
  ) => boolean | void;
  onSplitToken?: (tokenId: string, splitParts?: readonly [string, string]) => void;
  onMergeSelectedTokens?: (tokenIds: readonly string[], useZwnjJoin?: boolean) => void;
  onInsertTokenAfter?: (afterTokenId: string | null, text: string) => void;
  onClearSelection: () => void;
}

export const UnifiedSelectionActionBar: React.FC<UnifiedSelectionActionBarProps> = ({
  isFa,
  persianDigits,
  tokens,
  tracks,
  pcmSources,
  sampleRate = 48000,
  totalDurationSec,
  selectedTokenIds,
  selection,
  wordInteractionMode = 'NAVIGATION',
  deletedWordTokenIds = [],
  editingTokenId,
  onSaveSingleWordEdit,
  onStartEditSingleWord,
  onCancelSingleWordEdit,
  onPlaySelectionRange,
  onZoomToSelection,
  onCutSelectedWords,
  onCutWaveformRange,
  onDeleteSelectedWords,
  onRestoreWord,
  onRedactSelectedWords,
  onWsolaTimeStretchSelectedWords,
  onSplitToken,
  onMergeSelectedTokens,
  onInsertTokenAfter,
  onClearSelection,
}) => {
  const [draftWordText, setDraftWordText] = useState('');
  const [insertDraftOpen, setInsertDraftOpen] = useState(false);
  const [insertDraftText, setInsertDraftText] = useState('');
  const [confirmSoftDeleteOpen, setConfirmSoftDeleteOpen] = useState(false);

  useEffect(() => {
    if (!editingTokenId) {
      setDraftWordText('');
      return;
    }
    const tok = tokens.find((t) => t.id === editingTokenId);
    if (tok) {
      setDraftWordText(tok.displayText);
    }
  }, [editingTokenId, tokens]);

  useEffect(() => {
    setInsertDraftOpen(false);
    setInsertDraftText('');
  }, [selectedTokenIds]);

  const wordSpan = resolveSelectionAudioRange(tokens, selectedTokenIds, totalDurationSec);
  const multiWordCutSpec = computeMultiWordCutRange(tokens, selectedTokenIds);
  const barModel = resolveUnifiedSelectionBarModel({
    selectedWordCount: selectedTokenIds.length,
    wordSpan,
    wordTrackId: multiWordCutSpec?.trackId ?? null,
    waveformSelection: selection,
  });

  if (!barModel.active) {
    return null;
  }

  const syncSafetyDecision =
    barModel.kind === 'words' && multiWordCutSpec
      ? determineSyncSafeEditMode(
          tracks,
          multiWordCutSpec.trackId,
          multiWordCutSpec.range,
          tokens,
          pcmSources,
          sampleRate,
        )
      : null;

  const isSingleDeletedWord =
    wordInteractionMode === 'EDIT' &&
    selectedTokenIds.length === 1 &&
    deletedWordTokenIds.includes(selectedTokenIds[0]);

  const startLabel = formatNumberForLocale(barModel.startSec, {
    persianDigits,
    maximumFractionDigits: 2,
  });
  const endLabel = formatNumberForLocale(barModel.endSec, {
    persianDigits,
    maximumFractionDigits: 2,
  });
  const durLabel = formatNumberForLocale(barModel.durationSec, {
    persianDigits,
    maximumFractionDigits: 2,
  });

  const handlePlay = () => {
    onPlaySelectionRange?.({
      startSec: barModel.startSec,
      endSec: barModel.endSec,
      trackId: barModel.trackId,
      scope: barModel.scope,
    });
  };

  const handleRippleCut = () => {
    if (barModel.kind === 'words') {
      if (onCutSelectedWords(selectedTokenIds) !== false) {
        onClearSelection();
      }
    } else if (barModel.kind === 'range' && onCutWaveformRange) {
      const applied = onCutWaveformRange(
        {
          startFlicks: secondsToFlicks(barModel.startSec),
          endFlicks: secondsToFlicks(barModel.endSec),
        },
        barModel.trackId,
        'sync-locked-ripple-cut',
        barModel.scope,
      );
      if (applied !== false) {
        onClearSelection();
      }
    }
  };

  const handleRoomTone = () => {
    if (barModel.kind === 'words') {
      if (onCutSelectedWords(selectedTokenIds, 'in-place-room-tone-suppression') !== false) {
        onClearSelection();
      }
    } else if (barModel.kind === 'range' && onCutWaveformRange) {
      const applied = onCutWaveformRange(
        {
          startFlicks: secondsToFlicks(barModel.startSec),
          endFlicks: secondsToFlicks(barModel.endSec),
        },
        barModel.trackId,
        'in-place-room-tone-suppression',
        barModel.scope,
      );
      if (applied !== false) {
        onClearSelection();
      }
    }
  };

  const [showAdvancedDsp, setShowAdvancedDsp] = useState(false);

  return (
    <div
      data-testid="unified-selection-action-bar"
      className="px-3 sm:px-4 py-2 border-b border-[var(--avp-border)] bg-[var(--avp-accent-soft)]/55 space-y-2 text-xs shrink-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-[var(--avp-accent-text)]">
            {barModel.kind === 'words'
              ? `${formatNumberForLocale(barModel.wordCount, { persianDigits })} ${
                  isFa ? 'واژه انتخاب‌شده' : 'word(s) selected'
                }`
              : isFa
                ? 'بازه انتخاب‌شده:'
                : 'Selected Range:'}
          </span>
          <bdi
            dir="ltr"
            className="avp-bidi-num font-mono text-[11px] text-[var(--avp-text-secondary)]"
          >
            {startLabel}s – {endLabel}s (Δ {durLabel}s)
          </bdi>
          {syncSafetyDecision?.mode === 'in-place-room-tone-suppression' && (
            <span className="text-[11px] text-[var(--avp-warning-text)] font-medium">
              · {isFa ? 'پیشنهاد حفظ سینک: Room Tone' : 'Sync-Safe: Room Tone'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {onPlaySelectionRange && (
            <button
              type="button"
              data-testid="btn-unified-play-selection"
              onClick={handlePlay}
              className="avp-btn avp-btn-sm avp-btn-tonal min-h-[44px] sm:min-h-[28px]"
            >
              <Play className="w-3 h-3" strokeWidth={2} aria-hidden="true" />
              <span>{isFa ? 'پخش بازه' : 'Play Range'}</span>
            </button>
          )}

          <button
            type="button"
            data-testid="btn-unified-zoom-selection"
            onClick={() => onZoomToSelection(barModel.startSec, barModel.endSec)}
            title={isFa ? 'بزرگ‌نمایی روی بازه انتخابی' : 'Zoom to selection'}
            className="avp-btn avp-btn-sm avp-btn-outline min-h-[44px] sm:min-h-[28px]"
          >
            <Maximize2 className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
            <span>{isFa ? 'بزرگ‌نمایی انتخاب' : 'Zoom Sel'}</span>
          </button>

          {barModel.kind === 'words' && barModel.canEditSingleWord && (
            <button
              type="button"
              data-testid="btn-edit-word-spelling"
              onClick={() => {
                const tok = tokens.find((t) => t.id === selectedTokenIds[0]);
                if (tok) onStartEditSingleWord(tok.id, tok.displayText);
              }}
              title={
                isFa
                  ? 'اصلاح املای کلمه فقط در متن رونویسی — بدون تغییر فایل صوتی'
                  : 'Edit transcript text only — does not alter audio'
              }
              className="avp-btn avp-btn-sm avp-btn-outline min-h-[44px] sm:min-h-[28px]"
            >
              <Edit3 className="w-3 h-3 text-[var(--avp-accent)]" aria-hidden="true" />
              <span>{isFa ? 'ویرایش املای متن (بدون تغییر صوت)' : 'Edit Text Only'}</span>
            </button>
          )}

          {barModel.kind === 'words' && barModel.canEditSingleWord && onSplitToken && (
            <button
              type="button"
              data-testid="btn-split-word-token"
              onClick={() => {
                const tok = tokens.find((t) => t.id === selectedTokenIds[0]);
                if (tok && (tok.displayText ?? tok.originalText).trim().length >= 2) {
                  onSplitToken(tok.id);
                  onClearSelection();
                }
              }}
              title={
                isFa
                  ? 'تقسیم این واژه به دو واژه مجزا و علامت‌گذاری برای هم‌ترازی همتا'
                  : 'Split this token into two words and mark for HAMTA re-alignment'
              }
              className="avp-btn avp-btn-sm avp-btn-outline min-h-[44px] sm:min-h-[28px] whitespace-nowrap"
            >
              <Split className="w-3 h-3 text-[var(--avp-accent)]" aria-hidden="true" />
              <span>{isFa ? 'تقسیم واژه' : 'Split'}</span>
            </button>
          )}

          {barModel.kind === 'words' && selectedTokenIds.length >= 2 && onMergeSelectedTokens && (
            <button
              type="button"
              data-testid="btn-merge-word-tokens"
              onClick={() => {
                onMergeSelectedTokens(selectedTokenIds, false);
                onClearSelection();
              }}
              title={
                isFa
                  ? 'ادغام واژه‌های انتخاب‌شده و علامت‌گذاری برای هم‌ترازی همتا'
                  : 'Merge selected words and mark for HAMTA re-alignment'
              }
              className="avp-btn avp-btn-sm avp-btn-outline min-h-[44px] sm:min-h-[28px] whitespace-nowrap"
            >
              <GitMerge className="w-3 h-3 text-[var(--avp-accent)]" aria-hidden="true" />
              <span>{isFa ? 'ادغام واژه‌ها' : 'Merge'}</span>
            </button>
          )}

          {barModel.kind === 'words' && barModel.canEditSingleWord && onInsertTokenAfter && (
            <button
              type="button"
              data-testid="btn-insert-word-after"
              onClick={() => setInsertDraftOpen((v) => !v)}
              title={
                isFa
                  ? 'درج واژه جدید بعد از این واژه (نیازمند هم‌ترازی مجدد همتا)'
                  : 'Insert new word after selection (marks for HAMTA re-alignment)'
              }
              className="avp-btn avp-btn-sm avp-btn-outline min-h-[44px] sm:min-h-[28px] whitespace-nowrap"
            >
              <Plus className="w-3 h-3 text-[var(--avp-accent)]" aria-hidden="true" />
              <span>{isFa ? 'درج واژه' : 'Insert Word'}</span>
            </button>
          )}

          {barModel.kind === 'words' && wordInteractionMode === 'EDIT' && onDeleteSelectedWords && (
            <button
              type="button"
              data-testid="btn-delete-selected-words"
              onClick={() => setConfirmSoftDeleteOpen(true)}
              title={
                isFa
                  ? 'علامت حذف فقط در رونویسی — صوت و بازهٔ مبدأ بدون تغییر می‌مانند'
                  : 'Mark deleted in transcript only — audio and source timing stay unchanged'
              }
              className="avp-btn avp-btn-sm avp-btn-warning-tonal min-h-[44px] sm:min-h-[28px]"
            >
              <Trash2 className="w-3 h-3" aria-hidden="true" />
              <span>{isFa ? 'علامت حذف متن (بدون صوت)' : 'Mark Deleted (Text Only)'}</span>
            </button>
          )}

          {isSingleDeletedWord && onRestoreWord && (
            <button
              type="button"
              data-testid="btn-restore-selected-word"
              onClick={() => void onRestoreWord(selectedTokenIds[0])}
              title={
                isFa
                  ? 'برداشتن علامت حذف از رونویسی — بدون تغییر صوت'
                  : 'Clear transcript deletion mark — audio unchanged'
              }
              className="avp-btn avp-btn-sm avp-btn-tonal min-h-[44px] sm:min-h-[28px]"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              <span>{isFa ? 'بازگردانی علامت متن' : 'Restore Text Mark'}</span>
            </button>
          )}

          <button
            type="button"
            data-testid="btn-cut-selected-words"
            onClick={handleRippleCut}
            title={
              isFa
                ? 'برش صوت از تایم‌لاین (Ripple) — مستقل از علامت حذف متن'
                : 'Cut audio from the timeline (Ripple) — independent of text Mark Deleted'
            }
            className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[44px] sm:min-h-[28px] rounded-md bg-[var(--avp-danger-solid)] hover:opacity-90 text-[var(--avp-on-brand)] font-semibold cursor-pointer"
          >
            <Scissors className="w-3 h-3" aria-hidden="true" />
            <span>{isFa ? 'برش صوت (Ripple)' : 'Ripple Cut Audio'}</span>
          </button>

          <button
            type="button"
            data-testid="btn-toggle-selection-advanced"
            aria-expanded={showAdvancedDsp}
            onClick={() => setShowAdvancedDsp((v) => !v)}
            className="avp-btn avp-btn-sm avp-btn-ghost min-h-[44px] sm:min-h-[28px]"
          >
            <span>{isFa ? (showAdvancedDsp ? 'بستن پیشرفته' : 'ابزار پیشرفته') : showAdvancedDsp ? 'Hide advanced' : 'Advanced'}</span>
          </button>

          {showAdvancedDsp && (
            <>
              <button
                type="button"
                data-testid="btn-roomtone-cut-words"
                onClick={handleRoomTone}
                title={
                  isFa
                    ? 'جایگزینی بازهٔ صوت با Room Tone — مستقل از علامت حذف متن'
                    : 'Replace audio range with room tone — independent of text Mark Deleted'
                }
                className="avp-btn avp-btn-sm avp-btn-tonal min-h-[44px] sm:min-h-[28px]"
              >
                <VolumeX className="w-3 h-3" aria-hidden="true" />
                <span>{isFa ? 'سکوت درجا (Room Tone)' : 'In-Place Room Tone'}</span>
              </button>

              {barModel.kind === 'words' && onRedactSelectedWords && (
                <button
                  type="button"
                  data-testid="btn-redact-bleep-words"
                  onClick={() => {
                    if (onRedactSelectedWords(selectedTokenIds, 'BROADCAST_BLEEP_1KHZ') !== false) {
                      onClearSelection();
                    }
                  }}
                  title={isFa ? 'بوق سانسور ۱ کیلوهرتز' : '1kHz Bleep Redaction'}
                  className="avp-btn avp-btn-sm avp-btn-outline min-h-[44px] sm:min-h-[28px]"
                >
                  <ShieldAlert className="w-3 h-3 text-[var(--avp-warning)]" aria-hidden="true" />
                  <span>{isFa ? 'بوق 1kHz' : '1kHz Bleep'}</span>
                </button>
              )}

              {barModel.kind === 'words' && onWsolaTimeStretchSelectedWords && (
                <button
                  type="button"
                  data-testid="btn-wsola-fast-words"
                  onClick={() => {
                    if (onWsolaTimeStretchSelectedWords(selectedTokenIds, 1.2) !== false) {
                      onClearSelection();
                    }
                  }}
                  title={isFa ? 'تند کردن گفتار انتخابی (WSOLA 1.2x)' : 'Speed up selection (WSOLA 1.2x)'}
                  className="inline-flex avp-btn avp-btn-sm avp-btn-outline min-h-[44px] sm:min-h-[28px]"
                >
                  <Gauge className="w-3 h-3" aria-hidden="true" />
                  <bdi dir="ltr" className="avp-bidi-num">1.2x</bdi>
                </button>
              )}
            </>
          )}

          <button
            type="button"
            data-testid="btn-clear-unified-selection"
            onClick={onClearSelection}
            aria-label={isFa ? 'لغو انتخاب' : 'Clear selection'}
            className="avp-btn-icon avp-btn-icon-sm avp-touch-icon"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {editingTokenId && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!draftWordText.trim()) return;
            onSaveSingleWordEdit(editingTokenId, draftWordText.trim());
          }}
          className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-[var(--avp-border)]"
        >
          <label
            htmlFor="input-edit-word-text"
            className="text-[11px] text-[var(--avp-text-secondary)] shrink-0"
          >
            {isFa ? 'اصلاح فقط متن رونویسی:' : 'Transcript text only:'}
          </label>
          <input
            id="input-edit-word-text"
            type="text"
            autoFocus
            data-testid="input-edit-word-text"
            value={draftWordText}
            onChange={(e) => setDraftWordText(e.target.value)}
            dir="auto"
            className="flex-1 min-w-[160px] max-w-xs px-2.5 py-1 min-h-[44px] sm:min-h-[28px] rounded-lg border border-[var(--avp-accent)] bg-[var(--avp-surface)] text-xs text-[var(--avp-text)]"
          />
          <button
            type="submit"
            data-testid="btn-save-word-text"
            className="avp-btn avp-btn-primary avp-btn-sm min-h-[44px] sm:min-h-[28px]"
          >
            {isFa ? 'ذخیره متن' : 'Save Text'}
          </button>
          <button
            type="button"
            onClick={onCancelSingleWordEdit}
            className="avp-btn avp-btn-outline avp-btn-sm min-h-[44px] sm:min-h-[28px]"
          >
            {isFa ? 'انصراف' : 'Cancel'}
          </button>
        </form>
      )}

      {insertDraftOpen && onInsertTokenAfter && selectedTokenIds.length === 1 && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!insertDraftText.trim()) return;
            onInsertTokenAfter(selectedTokenIds[0], insertDraftText.trim());
            setInsertDraftOpen(false);
            setInsertDraftText('');
            onClearSelection();
          }}
          className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-[var(--avp-border)]"
        >
          <label
            htmlFor="input-insert-word-text"
            className="text-[11px] text-[var(--avp-text-secondary)] shrink-0"
          >
            {isFa ? 'درج واژه جدید پس از انتخاب:' : 'Insert word after selection:'}
          </label>
          <input
            id="input-insert-word-text"
            type="text"
            autoFocus
            data-testid="input-insert-word-text"
            value={insertDraftText}
            onChange={(e) => setInsertDraftText(e.target.value)}
            dir="auto"
            placeholder={isFa ? 'واژه فارسی...' : 'New word...'}
            className="flex-1 min-w-[160px] max-w-xs px-2.5 py-1 min-h-[44px] sm:min-h-[28px] rounded-lg border border-[var(--avp-accent)] bg-[var(--avp-surface)] text-xs text-[var(--avp-text)]"
          />
          <button
            type="submit"
            data-testid="btn-confirm-insert-word"
            className="avp-btn avp-btn-primary avp-btn-sm min-h-[44px] sm:min-h-[28px]"
          >
            {isFa ? 'افزودن به متن' : 'Insert'}
          </button>
          <button
            type="button"
            onClick={() => setInsertDraftOpen(false)}
            className="avp-btn avp-btn-outline avp-btn-sm min-h-[44px] sm:min-h-[28px]"
          >
            {isFa ? 'انصراف' : 'Cancel'}
          </button>
        </form>
      )}

      <AccessibleModal
        isOpen={confirmSoftDeleteOpen}
        onClose={() => setConfirmSoftDeleteOpen(false)}
        labelledBy="confirm-soft-delete-title"
        dir={isFa ? 'rtl' : 'ltr'}
        dataTestId="confirm-soft-delete-modal"
      >
        <div className="bg-[var(--avp-surface)] rounded-xl border border-[var(--avp-border)] shadow-xl max-w-md w-[min(92vw,28rem)] overflow-hidden">
          <div className="px-5 py-4 border-b border-[var(--avp-border)] space-y-1.5">
            <h3 id="confirm-soft-delete-title" className="text-sm font-bold text-[var(--avp-text)]">
              {isFa ? 'تأیید علامت حذف متن' : 'Confirm text Mark Deleted'}
            </h3>
            <p className="text-[12px] text-[var(--avp-text-secondary)] leading-relaxed">
              {isFa
                ? `${formatNumberForLocale(selectedTokenIds.length, { persianDigits })} واژه در رونویسی علامت حذف می‌شوند. صوت و بازهٔ مبدأ بدون تغییر می‌مانند و بازگردانی ممکن است.`
                : `${selectedTokenIds.length} word(s) will be soft-deleted in the transcript. Audio and source timing stay unchanged and can be restored.`}
            </p>
          </div>
          <div className="px-5 py-3 flex justify-end gap-2">
            <button
              type="button"
              className="avp-btn avp-btn-outline"
              onClick={() => setConfirmSoftDeleteOpen(false)}
            >
              {isFa ? 'انصراف' : 'Cancel'}
            </button>
            <button
              type="button"
              data-testid="btn-confirm-soft-delete"
              className="avp-btn avp-btn-primary"
              onClick={() => {
                void onDeleteSelectedWords?.(selectedTokenIds);
                setConfirmSoftDeleteOpen(false);
                onClearSelection();
              }}
            >
              {isFa ? 'تأیید حذف متن' : 'Confirm deletion'}
            </button>
          </div>
        </div>
      </AccessibleModal>
    </div>
  );
};
