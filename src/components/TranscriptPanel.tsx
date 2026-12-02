import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpenCheck,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Edit3,
  FileDiff,
  FileText,
  Gauge,
  Hash,
  ListTree,
  Loader2,
  Mic,
  Pause,
  Play,
  Scissors,
  Search,
  ShieldAlert,
  Sliders,
  Sparkles,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import {
  PersianWordToken,
  RecommendationActionMode,
  Track,
} from '../contracts/v1_2';
import { flicksToSeconds, secondsToFlicks } from '../engine/timebase';
import {
  computeMultiWordCutRange,
  determineSyncSafeEditMode,
} from '../engine/timeline';
import {
  compareReferenceScriptWithTranscript,
  computeTrilingualTranscriptStats,
  exportTranscriptToPraatTextGrid,
  exportTranscriptToSrt,
  exportTranscriptToVtt,
  ProsodyAndChaptersReport,
  searchTranscriptPhonetically,
} from '../engine/persianAsrTranscriber';
import { EnglishScriptRenderMode } from '../ai-engine/asr/MultilingualCodeSwitchAndArabicEngine';
import { AudioRedactionMaskMode } from '../../packages/audio-runtime';
import type { CompanionHealthResponse } from '../host-bridge/companion/CompanionWebClient';
import type { ShahabLocalRuntimeStatusResponse } from '../asr-core/ShahabLocalHttpClient';
import {
  computeInterWordGap,
  findTokensInTimeRange,
  resolvePlayheadTranscriptSync,
  resolveSelectionAudioRange,
  searchTranscriptTokens,
  selectContiguousTokenRange,
  shouldBreakTranscriptParagraph,
  reconcileSelectedTokenIds,
  findTrackAwareTokensInTimeRange,
  type InterWordGap,
} from '../utils/transcriptSync';
import type { WaveformSelectionState } from './AuditionTransportBar';
import { detectContentDirection, detectContentLang } from '../utils/bidi';
import { formatNumberForLocale, formatStudioTimecode } from '../utils/formatters';

type TranscriptLayer = 'display' | 'normalized' | 'original';

const HIGH_SCALE_WINDOW_THRESHOLD = 1500;
const HIGH_SCALE_PAGE_SIZE = 500;

export interface AsrInlineFeedbackState {
  readonly kind:
    | 'MODEL_NOT_INSTALLED'
    | 'CLOUD_UNCONFIGURED'
    | 'INFERENCE_ERROR'
    | 'NO_SPEECH'
    | 'READ_ONLY'
    | 'AUDIO_MISSING'
    | 'SUCCESS';
  readonly titleFa: string;
  readonly messageFa: string;
}

interface TranscriptPanelProps {
  tokens: PersianWordToken[];
  wordInteractionMode?: 'NAVIGATION' | 'EDIT';
  deletedWordTokenIds?: readonly string[];
  onToggleWordInteractionMode?: (mode: 'NAVIGATION' | 'EDIT') => void;
  onDeleteWord?: (tokenId: string) => boolean | void | Promise<boolean | void>;
  onRestoreWord?: (tokenId: string) => boolean | void | Promise<boolean | void>;
  onDeleteSelectedWords?: (tokenIds: readonly string[]) => boolean | void | Promise<boolean | void>;
  tracks: Track[];
  pcmSources?: Record<string, Float32Array>;
  sampleRate?: number;
  playheadSec: number;
  totalDurationSec?: number;
  locale?: 'fa' | 'en';
  persianDigits?: boolean;
  timecodeFormat?: 'mm:ss.ms' | 'hh:mm:ss';
  showTimestamps?: boolean;
  autoFollowPlayhead?: boolean;
  timelineSelection?: WaveformSelectionState | null;
  onSyncTimelineSelection?: (sel: WaveformSelectionState | null) => void;
  onPlaySelectionRange?: (sel: WaveformSelectionState) => void;
  isTranscribingAsr?: boolean;
  executionMode?: 'LOCAL' | 'CLOUD';
  cloudAsrConfigured?: boolean;
  companionHealth?: CompanionHealthResponse | null;
  isCheckingCompanion?: boolean;
  isInstallingNativeAsr?: boolean;
  hasBrowserInstalledModel?: boolean;
  shahabRuntimeStatus?: ShahabLocalRuntimeStatusResponse | null;
  isInstallingBrowserModel?: boolean;
  browserModelInstallPct?: number | null;
  projectSessionNonce?: number;
  asrInlineFeedback?: AsrInlineFeedbackState | null;
  onDismissAsrInlineFeedback?: () => void;
  onRetryCompanionConnection?: () => void;
  onInstallNativeCompanionEngine?: () => void;
  onInstallBrowserPersianModel?: (autoRunAfter?: boolean) => void;
  onLoadAndTranscribeSamplePersianAudio?: () => void;
  onRunCloudGeminiAsr?: () => void;
  onRunAcousticSegmentation?: () => void;
  onOpenLocalModelInstaller?: () => void;
  onSwitchToLocalExecutionMode?: () => void;
  onSeekSec: (sec: number) => void;
  onCutSelectedWords: (
    selectedTokenIds: string[],
    explicitMode?: RecommendationActionMode,
  ) => boolean | void;
  onUpdateTokenDisplayText: (tokenId: string, newDisplayText: string) => void;
  onRunPersianAsr: () => void;
  onRunForcedAlignment: (customPersianScript: string, targetTrackId: string) => void;
  onRestoreProsodicPunctuation?: () => void;
  onConvertColloquialToFormal?: () => void;
  onNormalizeNumbersAndCompounds?: () => void;
  onRedactSelectedWords?: (
    selectedTokenIds: string[],
    mode: AudioRedactionMaskMode,
  ) => boolean | void;
  prosodyAndChaptersReport?: ProsodyAndChaptersReport | null;
  onApplyCustomLexicon?: (customVocabularyCsv: string) => void;
  onWsolaTimeStretchSelectedWords?: (
    selectedTokenIds: string[],
    tempoRatio: number,
  ) => boolean | void;
  onPunchInSpectralMatchSelectedWords?: (selectedTokenIds: string[]) => boolean | void;
  onOptimizeTrilingualAsr?: (mode: EnglishScriptRenderMode) => void;
  englishRenderMode?: EnglishScriptRenderMode;
}

interface MemoWordProps {
  tok: PersianWordToken;
  index: number;
  textValue: string;
  showLanguageBadge: boolean;
  isActivePlayhead: boolean;
  isSpokenPast: boolean;
  activeProgressPct: number;
  isRtl: boolean;
  isSelected: boolean;
  isInTimelineSelection: boolean;
  isDeleted: boolean;
  isSearchHit: boolean;
  isCurrentSearchMatch: boolean;
  onWordClick: (tok: PersianWordToken, idx: number, e: React.MouseEvent<HTMLButtonElement>) => void;
  onWordDoubleClick: (tok: PersianWordToken, idx: number) => void;
  onWordKeyDown: (tok: PersianWordToken, idx: number, e: React.KeyboardEvent<HTMLButtonElement>) => void;
}

const TranscriptWordItem = React.memo<MemoWordProps>(
  ({
    tok,
    index,
    textValue,
    showLanguageBadge,
    isActivePlayhead,
    isSpokenPast,
    activeProgressPct,
    isRtl,
    isSelected,
    isInTimelineSelection,
    isDeleted,
    isSearchHit,
    isCurrentSearchMatch,
    onWordClick,
    onWordDoubleClick,
    onWordKeyDown,
  }) => {
    const startSec = flicksToSeconds(tok.range?.startFlicks ?? 0);
    const hasConfidence = Number.isFinite(tok.confidence) && tok.confidence > 0;
    const clampedPct = Math.max(4, Math.min(100, activeProgressPct));

    return (
      <button
        type="button"
        data-testid={`transcript-token-${tok.id}`}
        data-active-playhead={isActivePlayhead ? 'true' : undefined}
        data-spoken-past={isSpokenPast && !isActivePlayhead ? 'true' : undefined}
        aria-pressed={isSelected}
        onClick={(e) => onWordClick(tok, index, e)}
        onDoubleClick={() => onWordDoubleClick(tok, index)}
        onKeyDown={(e) => onWordKeyDown(tok, index, e)}
        title={`${tok.speakerName || 'گوینده'} · ${startSec.toFixed(2)}s${hasConfidence ? ` · ${(tok.confidence * 100).toFixed(0)}%` : ''}`}
        className={`group relative inline-flex items-baseline gap-1 px-1.5 pt-0.5 pb-1 rounded-md leading-snug transition-colors cursor-pointer ${
          isDeleted
            ? 'text-[var(--avp-danger)] line-through decoration-2 decoration-[var(--avp-danger)] bg-[var(--avp-danger-soft)]/60'
            : isSelected
            ? 'bg-[var(--avp-brand-solid)] text-[var(--avp-on-brand)] font-semibold'
            : isCurrentSearchMatch
              ? 'bg-[var(--avp-warning)] text-[var(--avp-text)] font-semibold ring-2 ring-[var(--avp-warning)]'
              : isSearchHit
                ? 'bg-[var(--avp-warning-soft)] text-[var(--avp-text)] ring-1 ring-[var(--avp-warning)] font-medium'
                : isActivePlayhead
                  ? 'bg-[var(--avp-brand)]/20 text-[var(--avp-text)] font-bold ring-1.5 ring-[var(--avp-brand)] shadow-xs'
                  : isInTimelineSelection
                    ? 'bg-[var(--avp-warning-soft)]/70 text-[var(--avp-text)] border-b-2 border-[var(--avp-warning)]'
                    : tok.isCrosstalkSuppressed
                      ? 'text-[var(--avp-text-faint)] line-through'
                      : tok.isDisfluency
                        ? 'bg-[var(--avp-danger-soft)] text-[var(--avp-danger)] ring-1 ring-inset ring-[var(--avp-danger)]/25 hover:opacity-90'
                        : tok.hasTrailingEzafeRisk
                          ? `${isSpokenPast ? 'text-[var(--avp-text-secondary)]' : 'text-[var(--avp-text)]'} underline decoration-dotted decoration-[var(--avp-warning)] underline-offset-4 hover:bg-[var(--avp-surface-hover)]`
                          : isSpokenPast
                            ? 'text-[var(--avp-text-secondary)]/85 hover:bg-[var(--avp-surface-hover)] hover:text-[var(--avp-text)]'
                            : 'text-[var(--avp-text)] font-medium hover:bg-[var(--avp-surface-hover)]'
        }`}
      >
        <span
          className={
            tok.isDisfluency && !isSelected
              ? 'underline decoration-dashed decoration-[var(--avp-danger)]/70 underline-offset-4'
              : ''
          }
        >
          {textValue}
        </span>
        {isActivePlayhead && (
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 inset-x-1 w-[calc(100%-8px)] h-[2.5px] rounded-full overflow-hidden"
            viewBox="0 0 100 3"
            preserveAspectRatio="none"
          >
            <rect
              x="0"
              y="0"
              width="100"
              height="3"
              rx="1.5"
              fill="currentColor"
              fillOpacity={isSelected ? '0.28' : '0.16'}
            />
            <rect
              x={isRtl ? 100 - clampedPct : 0}
              y="0"
              width={clampedPct}
              height="3"
              rx="1.5"
              fill={isSelected ? 'var(--avp-on-brand)' : 'var(--avp-brand)'}
            />
          </svg>
        )}
        {showLanguageBadge && tok.detectedLanguage === 'EN' && (
          <bdi
            dir="ltr"
            className={`text-[11px] font-mono leading-none px-0.5 rounded transition-opacity ${
              isSelected
                ? 'text-[var(--avp-on-brand)]/85'
                : 'text-[var(--avp-text-muted)]'
            }`}
          >
            EN
          </bdi>
        )}
        {showLanguageBadge && tok.detectedLanguage === 'AR' && (
          <bdi
            dir="ltr"
            className={`text-[11px] font-mono leading-none px-0.5 rounded transition-opacity ${
              isSelected
                ? 'text-[var(--avp-on-brand)]/85'
                : 'text-[var(--avp-accent-text)]'
            }`}
          >
            AR
          </bdi>
        )}
        {tok.hasTrailingEzafeRisk && (
          <AlertTriangle
            className={`w-3 h-3 shrink-0 self-center ${isSelected ? 'text-[var(--avp-on-brand)]' : 'text-[var(--avp-warning)]'}`}
            strokeWidth={1.75}
            aria-label="خطر کسره اضافه معلق"
          />
        )}
      </button>
    );
  },
);
TranscriptWordItem.displayName = 'TranscriptWordItem';

interface MemoGapProps {
  gap: InterWordGap;
  isFa: boolean;
  persianDigits: boolean;
  isActivePause: boolean;
  isSelectedGap: boolean;
  activeProgressPct: number;
  isRtl: boolean;
  onSelectGap: (gap: InterWordGap) => void;
}

const TranscriptGapItem = React.memo<MemoGapProps>(
  ({
    gap,
    isFa,
    persianDigits,
    isActivePause,
    isSelectedGap,
    activeProgressPct,
    isRtl,
    onSelectGap,
  }) => {
    const durLabel = formatNumberForLocale(gap.durationSec, {
      persianDigits,
      maximumFractionDigits: 1,
    });
    const clampedPct = Math.max(4, Math.min(100, activeProgressPct));
    const isSilence = gap.category === 'silence';
    const isPause = gap.category === 'pause';

    const titleText = isFa
      ? `${isSilence ? 'سکوت' : isPause ? 'مکث' : 'مکث کوتاه'} (${gap.durationSec.toFixed(2)} ثانیه · ${gap.startSec.toFixed(2)}s تا ${gap.endSec.toFixed(2)}s) — کلیک برای پرش و انتخاب`
      : `${isSilence ? 'Silence' : isPause ? 'Pause' : 'Brief pause'} (${gap.durationSec.toFixed(2)}s · ${gap.startSec.toFixed(2)}s–${gap.endSec.toFixed(2)}s) — click to seek & select`;

    return (
      <button
        type="button"
        data-testid="transcript-gap-marker"
        data-gap-category={gap.category}
        data-active-pause={isActivePause ? 'true' : undefined}
        aria-pressed={isSelectedGap}
        onClick={() => onSelectGap(gap)}
        title={titleText}
        aria-label={titleText}
        className={`relative inline-flex items-baseline gap-1 self-baseline rounded-md leading-snug transition-colors cursor-pointer select-none ${
          isSilence || isPause ? 'px-1.5 py-0.5 text-[11px]' : 'px-1 py-0.5 text-[10.5px]'
        } ${
          isActivePause
            ? 'bg-[var(--avp-warning-soft)] text-[var(--avp-warning-text)] font-semibold ring-1.5 ring-[var(--avp-warning)] shadow-xs'
            : isSelectedGap
              ? 'bg-[var(--avp-accent-soft)] text-[var(--avp-accent-text)] font-semibold ring-1.5 ring-[var(--avp-accent)]'
              : isSilence
                ? 'border border-dashed border-[var(--avp-warning)]/45 bg-[var(--avp-warning-soft)]/55 text-[var(--avp-warning-text)] hover:bg-[var(--avp-warning-soft)]'
                : isPause
                  ? 'border border-dashed border-[var(--avp-border-strong)] bg-[var(--avp-surface-secondary)]/85 text-[var(--avp-text-secondary)] hover:bg-[var(--avp-surface-hover)] hover:text-[var(--avp-text)]'
                  : 'border border-transparent bg-transparent text-[var(--avp-text-muted)]/75 hover:border-[var(--avp-border)] hover:bg-[var(--avp-surface-hover)] hover:text-[var(--avp-text-secondary)]'
        }`}
      >
        {isSilence ? (
          <VolumeX
            className="w-3 h-3 shrink-0 self-center opacity-85"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        ) : isPause ? (
          <Pause
            className="w-2.5 h-2.5 shrink-0 self-center opacity-80"
            strokeWidth={2}
            aria-hidden="true"
          />
        ) : (
          <span aria-hidden="true" className="text-[10.5px] tracking-tighter opacity-70">
            ··
          </span>
        )}
        {(isSilence || isPause) && (
          <span className="font-medium">
            {isSilence ? (isFa ? 'سکوت' : 'Silence') : isFa ? 'مکث' : 'Pause'}
          </span>
        )}
        <bdi dir="ltr" className="avp-bidi-num text-[10.5px]">
          {durLabel}s
        </bdi>
        {isActivePause && (
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 inset-x-1 w-[calc(100%-8px)] h-[2px] rounded-full overflow-hidden"
            viewBox="0 0 100 2"
            preserveAspectRatio="none"
          >
            <rect x="0" y="0" width="100" height="2" rx="1" fill="currentColor" fillOpacity="0.18" />
            <rect
              x={isRtl ? 100 - clampedPct : 0}
              y="0"
              width={clampedPct}
              height="2"
              rx="1"
              fill="var(--avp-warning)"
            />
          </svg>
        )}
      </button>
    );
  },
);
TranscriptGapItem.displayName = 'TranscriptGapItem';

export const TranscriptPanel: React.FC<TranscriptPanelProps> = ({
  tokens,
  wordInteractionMode = 'NAVIGATION',
  deletedWordTokenIds = [],
  onToggleWordInteractionMode,
  onDeleteWord,
  onRestoreWord,
  onDeleteSelectedWords,
  tracks,
  pcmSources,
  sampleRate,
  playheadSec,
  totalDurationSec = 12,
  locale = 'fa',
  persianDigits = false,
  timecodeFormat = 'mm:ss.ms',
  showTimestamps = true,
  autoFollowPlayhead = true,
  timelineSelection = null,
  onSyncTimelineSelection,
  onPlaySelectionRange,
  isTranscribingAsr = false,
  executionMode = 'LOCAL',
  cloudAsrConfigured = false,
  companionHealth = null,
  isCheckingCompanion = false,
  isInstallingNativeAsr = false,
  hasBrowserInstalledModel = false,
  shahabRuntimeStatus = null,
  isInstallingBrowserModel = false,
  browserModelInstallPct = null,
  projectSessionNonce = 0,
  asrInlineFeedback = null,
  onDismissAsrInlineFeedback,
  onRetryCompanionConnection,
  onInstallNativeCompanionEngine,
  onInstallBrowserPersianModel,
  onLoadAndTranscribeSamplePersianAudio,
  onRunCloudGeminiAsr,
  onRunAcousticSegmentation,
  onOpenLocalModelInstaller,
  onSwitchToLocalExecutionMode,
  onSeekSec,
  onCutSelectedWords,
  onUpdateTokenDisplayText,
  onRunPersianAsr,
  onRunForcedAlignment,
  onRestoreProsodicPunctuation,
  onConvertColloquialToFormal,
  onNormalizeNumbersAndCompounds,
  onRedactSelectedWords,
  prosodyAndChaptersReport,
  onApplyCustomLexicon,
  onWsolaTimeStretchSelectedWords,
  onPunchInSpectralMatchSelectedWords,
  onOptimizeTrilingualAsr,
  englishRenderMode = 'LATIN_TECHNICAL',
}) => {
  const isFa = locale === 'fa';
  const [layer, setLayer] = useState<TranscriptLayer>('display');
  const [selectedTokenIds, setSelectedTokenIds] = useState<string[]>([]);
  const [anchorTokenIndex, setAnchorTokenIndex] = useState<number | null>(null);
  const [anchorTokenId, setAnchorTokenId] = useState<string | null>(null);
  const [editingTokenId, setEditingTokenId] = useState<string | null>(null);
  const [editingTextValue, setEditingTextValue] = useState<string>('');
  const [showAdvancedTools, setShowAdvancedTools] = useState<boolean>(false);
  const [showForcedAlignDrawer, setShowForcedAlignDrawer] = useState<boolean>(false);
  const [forcedAlignError, setForcedAlignError] = useState<string | null>(null);
  const forcedAlignInputRef = useRef<HTMLTextAreaElement | null>(null);
  const streamContainerRef = useRef<HTMLDivElement | null>(null);
  const [forcedAlignTrackId, setForcedAlignTrackId] = useState<string>(
    () => tracks[0]?.id ?? 'track-host',
  );
  const [customScriptText, setCustomScriptText] = useState<string>(() =>
    tokens
      .filter((t) => t.trackId === (tracks[0]?.id ?? 'track-host'))
      .map((t) => t.displayText)
      .join(' '),
  );
  const [phoneticQuery, setPhoneticQuery] = useState<string>('');
  const [showMobileSearch, setShowMobileSearch] = useState<boolean>(false);
  const [activeMatchIdx, setActiveMatchIdx] = useState<number>(0);
  const [subtitlePreviewMode, setSubtitlePreviewMode] = useState<
    'none' | 'srt' | 'vtt' | 'textgrid'
  >('none');
  const [showScriptDiffDrawer, setShowScriptDiffDrawer] = useState<boolean>(false);
  const [referenceBookScript, setReferenceBookScript] = useState<string>(
    'سلام امروز پادکست جذاب ما درباره هوش مصنوعی صحبت می‌کنیم و نتیجه‌هایش عالی است',
  );
  const [showProsodyLexiconDrawer, setShowProsodyLexiconDrawer] = useState<boolean>(false);
  const [customLexiconInput, setCustomLexiconInput] = useState<string>(
    'طالقانی، تایپ‌اسکریپت، آواپرداز، صحبت، پادکست، هوش مصنوعی',
  );
  const [windowPage, setWindowPage] = useState<number>(0);
  const [showInterWordPauses, setShowInterWordPauses] = useState<boolean>(true);

  useEffect(() => {
    const firstTrackId = tracks[0]?.id ?? 'track-host';
    setForcedAlignTrackId(firstTrackId);
    const nextTrackText = tokens
      .filter((t) => t.trackId === firstTrackId)
      .map((t) => t.displayText)
      .join(' ');
    setCustomScriptText(nextTrackText);
    setSelectedTokenIds([]);
    setAnchorTokenIndex(null);
    setAnchorTokenId(null);
    setEditingTokenId(null);
    setForcedAlignError(null);
    setWindowPage(0);
  }, [projectSessionNonce]);

  useEffect(() => {
    if (tracks.length > 0 && !tracks.some((t) => t.id === forcedAlignTrackId)) {
      setForcedAlignTrackId(tracks[0].id);
    }
  }, [tracks, forcedAlignTrackId]);

  useEffect(() => {
    const handleModeShortcut = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest('input, textarea, select, [contenteditable="true"]'))
      ) {
        return;
      }
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key.toLowerCase() === 'n') {
        event.preventDefault();
        onToggleWordInteractionMode?.('NAVIGATION');
      } else if (event.key.toLowerCase() === 'e') {
        event.preventDefault();
        onToggleWordInteractionMode?.('EDIT');
      }
    };
    window.addEventListener('keydown', handleModeShortcut);
    return () => window.removeEventListener('keydown', handleModeShortcut);
  }, [onToggleWordInteractionMode]);

  const playheadFlicks = secondsToFlicks(playheadSec);

  // O(log N) active word + active inter-word pause/silence lookup for smooth follow-along
  const playheadSync = useMemo(
    () => resolvePlayheadTranscriptSync(tokens, playheadFlicks, totalDurationSec),
    [tokens, playheadFlicks, totalDurationSec],
  );
  const activePlayheadTokenIndex = playheadSync.activeTokenIndex;
  const activeWordProgressPct = Math.round(playheadSync.activeTokenProgress * 100);
  const activeGap = playheadSync.activeGap;
  const activeGapProgressPct = activeGap ? Math.round(activeGap.progress * 100) : 0;
  const hasPlaybackAdvanced = playheadSec > 0.05;

  const isWindowed = tokens.length > HIGH_SCALE_WINDOW_THRESHOLD;
  const totalPages = isWindowed ? Math.ceil(tokens.length / HIGH_SCALE_PAGE_SIZE) : 1;

  // Auto-follow playhead across pages and scroll active word OR active pause into view when enabled
  useEffect(() => {
    if (!autoFollowPlayhead) return;
    const focusIdx =
      activePlayheadTokenIndex >= 0
        ? activePlayheadTokenIndex
        : playheadSync.lastPassedTokenIndex >= 0
          ? playheadSync.lastPassedTokenIndex
          : -1;
    if (isWindowed && focusIdx >= 0) {
      const targetPage = Math.floor(focusIdx / HIGH_SCALE_PAGE_SIZE);
      if (targetPage !== windowPage) setWindowPage(targetPage);
    }
    if (activePlayheadTokenIndex < 0 && !activeGap) return;
    const container = streamContainerRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>(
      '[data-active-playhead="true"], [data-active-pause="true"]',
    );
    if (activeEl) {
      const cRect = container.getBoundingClientRect();
      const eRect = activeEl.getBoundingClientRect();
      if (eRect.top < cRect.top + 16 || eRect.bottom > cRect.bottom - 16) {
        activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }
  }, [
    autoFollowPlayhead,
    activePlayheadTokenIndex,
    activeGap,
    playheadSync.lastPassedTokenIndex,
    isWindowed,
    windowPage,
  ]);

  const visibleSliceStart = isWindowed ? windowPage * HIGH_SCALE_PAGE_SIZE : 0;
  const visibleTokens = useMemo(
    () =>
      isWindowed
        ? tokens.slice(visibleSliceStart, visibleSliceStart + HIGH_SCALE_PAGE_SIZE)
        : tokens,
    [tokens, isWindowed, visibleSliceStart],
  );

  // Clean up any stale selected IDs if tokens changed after a cut or Undo
  const activeSelectedIds = useMemo(() => {
    if (selectedTokenIds.length === 0) return [];
    return [...reconcileSelectedTokenIds(selectedTokenIds, tokens)];
  }, [tokens, selectedTokenIds]);

  const selectedIdSet = useMemo(() => new Set(activeSelectedIds), [activeSelectedIds]);

  useEffect(() => {
    if (selectedTokenIds.length === 0) return;
    const reconciled = reconcileSelectedTokenIds(selectedTokenIds, tokens);
    if (
      reconciled.length !== selectedTokenIds.length ||
      reconciled.some((id, index) => id !== selectedTokenIds[index])
    ) {
      setSelectedTokenIds([...reconciled]);
      if (reconciled.length === 0) {
        onSyncTimelineSelection?.(null);
      }
    }
  }, [tokens, selectedTokenIds, onSyncTimelineSelection]);

  useEffect(() => {
    if (!anchorTokenId) {
      setAnchorTokenIndex(null);
      return;
    }
    const index = tokens.findIndex((token) => token.id === anchorTokenId);
    setAnchorTokenIndex(index >= 0 ? index : null);
  }, [tokens, anchorTokenId]);

  // Reverse sync: highlight tokens inside current Timeline selection
  const timelineSelectedTokenIdSet = useMemo(() => {
    if (!timelineSelection) return new Set<string>();
    const matched = findTrackAwareTokensInTimeRange(
      tokens,
      timelineSelection.startSec,
      timelineSelection.endSec,
      timelineSelection.trackId,
    );
    return new Set(matched.map((t) => t.id));
  }, [tokens, timelineSelection]);

  // Combined Persian/Arabic/ZWNJ + phonetic search
  const normalizedSearchResult = useMemo(
    () => searchTranscriptTokens(tokens, phoneticQuery),
    [tokens, phoneticQuery],
  );

  const phoneticHits = useMemo(
    () =>
      phoneticQuery.trim().length > 0 && tokens.length <= 15_000
        ? searchTranscriptPhonetically(tokens, phoneticQuery)
        : [],
    [tokens, phoneticQuery],
  );

  const searchMatchedIds = useMemo(() => {
    const ordered: string[] = [];
    const seen = new Set<string>();
    for (const id of normalizedSearchResult.matchedTokenIds) {
      if (!seen.has(id)) {
        seen.add(id);
        ordered.push(id);
      }
    }
    for (const h of phoneticHits) {
      for (const id of h.matchedTokenIds) {
        if (!seen.has(id)) {
          seen.add(id);
          ordered.push(id);
        }
      }
    }
    return ordered;
  }, [normalizedSearchResult, phoneticHits]);

  const searchMatchedTokenIdSet = useMemo(() => new Set(searchMatchedIds), [searchMatchedIds]);

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [phoneticQuery]);

  const currentSearchMatchId =
    searchMatchedIds.length > 0
      ? searchMatchedIds[activeMatchIdx % searchMatchedIds.length]
      : null;

  const jumpToSearchMatch = (nextIdx: number) => {
    if (searchMatchedIds.length === 0) return;
    const wrapped = (nextIdx + searchMatchedIds.length) % searchMatchedIds.length;
    setActiveMatchIdx(wrapped);
    const targetId = searchMatchedIds[wrapped];
    const tokIdx = tokens.findIndex((t) => t.id === targetId);
    if (tokIdx >= 0) {
      if (isWindowed) {
        setWindowPage(Math.floor(tokIdx / HIGH_SCALE_PAGE_SIZE));
      }
      onSeekSec(flicksToSeconds(tokens[tokIdx].range?.startFlicks ?? 0));
    }
  };

  const trilingualStats = useMemo(() => computeTrilingualTranscriptStats(tokens), [tokens]);

  const scriptDiffReport = useMemo(() => {
    if (!showScriptDiffDrawer) return null;
    const primaryTrackId = tracks[0]?.id ?? 'track-host';
    return compareReferenceScriptWithTranscript({
      referenceScript: referenceBookScript,
      tokens,
      targetTrackId: primaryTrackId,
    });
  }, [showScriptDiffDrawer, referenceBookScript, tokens, tracks]);

  const multiWordCutSpec = useMemo(
    () => computeMultiWordCutRange(tokens, activeSelectedIds),
    [tokens, activeSelectedIds],
  );

  const validatedSelectedAudioRange = useMemo(
    () => resolveSelectionAudioRange(tokens, activeSelectedIds, totalDurationSec),
    [tokens, activeSelectedIds, totalDurationSec],
  );

  const syncSafetyDecision = useMemo(() => {
    if (!multiWordCutSpec) return null;
    return determineSyncSafeEditMode(
      tracks,
      multiWordCutSpec.trackId,
      multiWordCutSpec.range,
      tokens,
      pcmSources,
      sampleRate,
    );
  }, [tracks, multiWordCutSpec, tokens, pcmSources, sampleRate]);

  const subtitlePreviewContent = useMemo(() => {
    if (subtitlePreviewMode === 'srt') return exportTranscriptToSrt(tokens);
    if (subtitlePreviewMode === 'vtt') return exportTranscriptToVtt(tokens);
    if (subtitlePreviewMode === 'textgrid') {
      return exportTranscriptToPraatTextGrid(tokens, totalDurationSec);
    }
    return '';
  }, [tokens, subtitlePreviewMode, totalDurationSec]);

  const syncSelectionToTimeline = useCallback(
    (ids: string[], trackId: string) => {
      if (!onSyncTimelineSelection) return;
      if (ids.length === 0) {
        onSyncTimelineSelection(null);
        return;
      }
      const span = resolveSelectionAudioRange(tokens, ids, totalDurationSec);
      if (span) {
        onSyncTimelineSelection({
          startSec: span.startSec,
          endSec: span.endSec,
          trackId,
          scope: 'all',
        });
      }
    },
    [onSyncTimelineSelection, tokens, totalDurationSec],
  );

  const handleGapClick = useCallback(
    (gap: InterWordGap) => {
      onSeekSec(gap.startSec);
      setSelectedTokenIds([]);
      setEditingTokenId(null);
      onSyncTimelineSelection?.({
        startSec: gap.startSec,
        endSec: gap.endSec,
        trackId: gap.trackId,
        scope: 'all',
      });
    },
    [onSeekSec, onSyncTimelineSelection],
  );

  const handleWordClick = useCallback(
    (tok: PersianWordToken, globalIndex: number, e: React.MouseEvent<HTMLButtonElement>) => {
      const startSec = flicksToSeconds(tok.range?.startFlicks ?? 0);
      onSeekSec(startSec);

      if (e.shiftKey && anchorTokenIndex !== null) {
        const trackMap = new Map<string, string>();
        for (let i = 0; i < tokens.length; i++) {
          trackMap.set(tokens[i].id, tokens[i].trackId);
        }
        const rangeIds = selectContiguousTokenRange(tokens, anchorTokenIndex, globalIndex).filter(
          (id) => trackMap.get(id) === tok.trackId,
        );
        setSelectedTokenIds(rangeIds);
        syncSelectionToTimeline(rangeIds, tok.trackId);
        return;
      }

      setAnchorTokenIndex(globalIndex);
      setAnchorTokenId(tok.id);
      setAnchorTokenId(tok.id);
      if (e.ctrlKey || e.metaKey) {
        const validSet = new Set(tokens.map((t) => t.id));
        const validPrev = activeSelectedIds.filter((id) => validSet.has(id));
        let next: string[];
        if (validPrev.includes(tok.id)) {
          next = validPrev.filter((id) => id !== tok.id);
        } else {
          const existingTrackId =
            validPrev.length > 0
              ? tokens.find((t) => t.id === validPrev[0])?.trackId
              : tok.trackId;
          next =
            existingTrackId && existingTrackId !== tok.trackId
              ? [tok.id]
              : [...validPrev, tok.id];
        }
        setSelectedTokenIds(next);
        syncSelectionToTimeline(next, tok.trackId);
        return;
      }

      // Plain click selects the single clicked word (or deselects if it was the sole selection)
      const isSoleSelected =
        activeSelectedIds.length === 1 && activeSelectedIds[0] === tok.id;
      const next = isSoleSelected ? [] : [tok.id];
      setSelectedTokenIds(next);
      syncSelectionToTimeline(next, tok.trackId);
    },
    [activeSelectedIds, anchorTokenIndex, onSeekSec, syncSelectionToTimeline, tokens],
  );

  const handleWordDoubleClick = useCallback(
    (tok: PersianWordToken, globalIndex: number) => {
      const startSec = flicksToSeconds(tok.range?.startFlicks ?? 0);
      onSeekSec(startSec);
      setAnchorTokenIndex(globalIndex);
      setSelectedTokenIds([tok.id]);
      syncSelectionToTimeline([tok.id], tok.trackId);
      setEditingTokenId(tok.id);
      setEditingTextValue(tok.displayText);
    },
    [onSeekSec, syncSelectionToTimeline],
  );

  const handleWordKeyDown = useCallback(
    (tok: PersianWordToken, globalIndex: number, e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (e.nativeEvent.isComposing) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && wordInteractionMode === 'EDIT') {
        e.preventDefault();
        if (deletedWordTokenIds.includes(tok.id)) {
          onRestoreWord?.(tok.id);
        } else {
          onDeleteSelectedWords?.([tok.id]);
        }
        return;
      }
      if (e.key === 'Escape') {
        setSelectedTokenIds([]);
        setEditingTokenId(null);
        onSyncTimelineSelection?.(null);
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const step = isFa
          ? e.key === 'ArrowLeft'
            ? 1
            : -1
          : e.key === 'ArrowRight'
            ? 1
            : -1;
        const nextIdx = Math.max(0, Math.min(tokens.length - 1, globalIndex + step));
        if (nextIdx === globalIndex) return;
        e.preventDefault();
        const nextTok = tokens[nextIdx];
        if (!nextTok) return;
        if (e.shiftKey) {
          const base = anchorTokenIndex ?? globalIndex;
          const rangeIds = selectContiguousTokenRange(tokens, base, nextIdx);
          setSelectedTokenIds(rangeIds);
          syncSelectionToTimeline(rangeIds, nextTok.trackId);
        } else {
          setAnchorTokenIndex(nextIdx);
          setSelectedTokenIds([nextTok.id]);
          syncSelectionToTimeline([nextTok.id], nextTok.trackId);
        }
        onSeekSec(flicksToSeconds(nextTok.range?.startFlicks ?? 0));
      }
    },
    [anchorTokenIndex, isFa, onSeekSec, onSyncTimelineSelection, syncSelectionToTimeline, tokens],
  );

  const handleStartEditSingleWord = () => {
    if (activeSelectedIds.length !== 1) return;
    const tok = tokens.find((t) => t.id === activeSelectedIds[0]);
    if (!tok) return;
    setEditingTokenId(tok.id);
    setEditingTextValue(tok.displayText);
  };

  const handleSaveSingleWordEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTokenId || !editingTextValue.trim()) return;
    onUpdateTokenDisplayText(editingTokenId, editingTextValue.trim());
    setEditingTokenId(null);
    setSelectedTokenIds([]);
  };

  const handleApplyCut = (explicitMode?: RecommendationActionMode) => {
    if (activeSelectedIds.length === 0) return;
    const applied = onCutSelectedWords(activeSelectedIds, explicitMode);
    if (applied !== false) {
      setSelectedTokenIds([]);
      setEditingTokenId(null);
      onSyncTimelineSelection?.(null);
    }
  };

  const handlePreviewSelectedWords = () => {
    if (!validatedSelectedAudioRange || !onPlaySelectionRange) return;
    const trackId = multiWordCutSpec?.trackId ?? tracks[0]?.id ?? 'track-host';
    onPlaySelectionRange({
      startSec: validatedSelectedAudioRange.startSec,
      endSec: validatedSelectedAudioRange.endSec,
      trackId,
      scope: 'all',
    });
  };

  const handleDownloadSubtitleFile = (format: 'srt' | 'vtt' | 'textgrid') => {
    const content =
      format === 'srt'
        ? exportTranscriptToSrt(tokens)
        : format === 'vtt'
          ? exportTranscriptToVtt(tokens)
          : exportTranscriptToPraatTextGrid(tokens, totalDurationSec);
    const ext = format === 'textgrid' ? 'TextGrid' : format;
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `avapardaz-transcript.${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const openForcedAlignDrawer = () => {
    setShowAdvancedTools(true);
    setShowForcedAlignDrawer(true);
    setForcedAlignError(null);
    const targetId = tracks.some((t) => t.id === forcedAlignTrackId)
      ? forcedAlignTrackId
      : (tracks[0]?.id ?? 'track-host');
    setForcedAlignTrackId(targetId);
    const currentTrackText = tokens
      .filter((t) => t.trackId === targetId)
      .map((t) => t.displayText)
      .join(' ');
    setCustomScriptText(currentTrackText);
    setTimeout(() => forcedAlignInputRef.current?.focus(), 0);
  };

  const handleExecuteForcedAlign = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customScriptText.trim()) {
      setForcedAlignError(
        isFa ? 'لطفاً ابتدا متن گفتار را وارد کنید.' : 'Please enter speech text first.',
      );
      forcedAlignInputRef.current?.focus();
      return;
    }
    setForcedAlignError(null);
    onRunForcedAlignment(customScriptText.trim(), forcedAlignTrackId);
    setShowForcedAlignDrawer(false);
    setSelectedTokenIds([]);
  };

  const handleSelectAllSearchHits = () => {
    if (searchMatchedIds.length === 0) return;
    const firstTok = tokens.find((t) => t.id === searchMatchedIds[0]);
    if (!firstTok) return;
    const sameTrackIds = searchMatchedIds.filter((id) => {
      const tok = tokens.find((t) => t.id === id);
      return tok?.trackId === firstTok.trackId;
    });
    setSelectedTokenIds(sameTrackIds);
    syncSelectionToTimeline(sameTrackIds, firstTok.trackId);
    onSeekSec(flicksToSeconds(firstTok.range?.startFlicks ?? 0));
  };

  const layerLabels: { id: TranscriptLayer; label: string }[] = [
    { id: 'display', label: isFa ? 'نمایشی' : 'Display' },
    { id: 'normalized', label: isFa ? 'نرمال' : 'Norm' },
    { id: 'original', label: isFa ? 'خام' : 'Raw' },
  ];

  // Group visible words into contiguous editorial speaker-turn / paragraph rows
  // and precompute inter-word gaps once so 60fps playback ticks avoid redundant work.
  const speakerTurns = useMemo(() => {
    const groups: Array<{
      key: string;
      speakerLabel: string;
      rawSpeakerName: string;
      trackId: string;
      isSecondaryTrack: boolean;
      startSec: number;
      items: Array<{
        tok: PersianWordToken;
        globalIdx: number;
        textValue: string;
        precedingGap: InterWordGap | null;
      }>;
      trailingGap: InterWordGap | null;
    }> = [];

    let lastEmittedTok: PersianWordToken | null = null;
    let lastEmittedText = '';

    for (let localIdx = 0; localIdx < visibleTokens.length; localIdx++) {
      const tok = visibleTokens[localIdx];
      const globalIdx = visibleSliceStart + localIdx;
      const textValue =
        layer === 'original'
          ? (tok.originalText ?? tok.displayText ?? '')
          : layer === 'normalized'
            ? (tok.normalizedText ?? tok.displayText ?? '')
            : (tok.displayText ?? tok.originalText ?? '');

      if (layer === 'display' && textValue.trim().length === 0) continue;

      // Precompute preceding inter-word / opening / cross-turn gap
      let precedingGap: InterWordGap | null = null;
      if (globalIdx === 0) {
        precedingGap = computeInterWordGap(null, tok);
      } else {
        let prevAnchor: PersianWordToken | null =
          lastEmittedTok ?? tokens[globalIdx - 1] ?? null;
        if (lastEmittedTok === null && globalIdx > 1) {
          for (let b = globalIdx - 2; b >= Math.max(0, globalIdx - 4); b--) {
            const cand = tokens[b];
            if (
              cand?.range &&
              (!prevAnchor?.range || cand.range.endFlicks > prevAnchor.range.endFlicks)
            ) {
              prevAnchor = cand;
            }
          }
        }
        precedingGap = computeInterWordGap(prevAnchor, tok);
      }

      const rawSpeakerName = (tok.speakerName ?? '').trim();
      const startSec = flicksToSeconds(tok.range?.startFlicks ?? 0);
      const trackIdx = tracks.findIndex((t) => t.id === tok.trackId);
      const trackSpeaker = trackIdx >= 0 ? (tracks[trackIdx]?.speakerLabel ?? '').trim() : '';
      const displaySpeaker = rawSpeakerName || trackSpeaker || (isFa ? 'گوینده' : 'Speaker');
      const isSecondaryTrack =
        trackIdx >= 0 ? trackIdx % 2 === 1 : tok.trackId.includes('guest');

      const lastGroup = groups[groups.length - 1];
      const speakerOrTrackChanged =
        !lastGroup ||
        lastGroup.trackId !== tok.trackId ||
        lastGroup.rawSpeakerName !== rawSpeakerName;

      const paragraphBreak =
        !speakerOrTrackChanged &&
        shouldBreakTranscriptParagraph({
          currentTurnWordCount: lastGroup.items.length,
          precedingGap,
          prevWordText: lastEmittedText,
        });

      if (speakerOrTrackChanged || paragraphBreak) {
        groups.push({
          key: `${tok.id}-${globalIdx}`,
          speakerLabel: `${displaySpeaker}:`,
          rawSpeakerName,
          trackId: tok.trackId,
          isSecondaryTrack,
          startSec,
          items: [{ tok, globalIdx, textValue, precedingGap }],
          trailingGap: null,
        });
      } else {
        lastGroup.items.push({ tok, globalIdx, textValue, precedingGap });
      }

      lastEmittedTok = tok;
      lastEmittedText = textValue;
    }

    // Trailing silence after the final token of the entire transcript
    const isLastWindowPage = !isWindowed || windowPage === totalPages - 1;
    if (isLastWindowPage && groups.length > 0) {
      const finalGroup = groups[groups.length - 1];
      const lastTok = finalGroup.items[finalGroup.items.length - 1]?.tok;
      if (lastTok) {
        let maxEndTok = lastTok;
        for (let b = Math.max(0, tokens.length - 4); b < tokens.length; b++) {
          const cand = tokens[b];
          if (cand?.range && cand.range.endFlicks > (maxEndTok.range?.endFlicks ?? 0)) {
            maxEndTok = cand;
          }
        }
        finalGroup.trailingGap = computeInterWordGap(maxEndTok, null, { totalDurationSec });
      }
    }

    return groups;
  }, [
    visibleTokens,
    visibleSliceStart,
    layer,
    tokens,
    tracks,
    isFa,
    isWindowed,
    windowPage,
    totalPages,
    totalDurationSec,
  ]);

  return (
    <section
      data-testid="transcript-panel"
      aria-label={isFa ? 'تدوین متن‌محور و رونویسی' : 'Text-Based Transcript Editor'}
      className="avp-pane relative flex-1 flex flex-col min-h-0 overflow-hidden"
    >
      {/* Responsive Editorial Toolbar (2-Row Collision-Free <640px Mobile, Single-Line >=38px Desktop) */}
      <div className="min-h-[44px] sm:min-h-[38px] sm:h-[38px] px-2.5 sm:px-3 py-1.5 sm:py-0 border-b border-[var(--avp-border)] bg-[var(--avp-surface)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-2 shrink-0">
        {/* Row 1 (<sm) / Start (sm+): Title + Word Count Pill + Inline Desktop Search / Mobile Search Toggle */}
        <div className="flex items-center justify-between sm:justify-start gap-1.5 sm:gap-2 min-w-0 sm:flex-1">
          <div className="flex items-center gap-1.5 shrink-0">
            <h2 className="text-[12px] sm:text-[12.5px] font-bold text-[var(--avp-text)] whitespace-nowrap">
              {isFa ? 'متن رونویسی' : 'Transcript'}
            </h2>
            <span
              data-testid="transcript-token-count"
              className="inline-flex items-center h-[22px] px-1.5 rounded bg-[var(--avp-surface-secondary)] border border-[var(--avp-border-subtle)] text-[11px] font-medium text-[var(--avp-text-secondary)] whitespace-nowrap"
            >
              <bdi dir="ltr" className="avp-bidi-num font-mono font-semibold">{tokens.length}</bdi>
              <span className="hidden xl:inline ms-1">{isFa ? 'واژه' : 'words'}</span>
            </span>
          </div>

          <span className="avp-divider-v hidden xl:inline-block" aria-hidden="true" />

          {/* Desktop Inline Search Input (xl+) */}
          <div className="hidden xl:flex items-center gap-1 flex-1 min-w-0 max-w-[220px]">
            <div className="relative flex-1 min-w-0">
              <Search
                className="w-3.5 h-3.5 text-[var(--avp-text-faint)] absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <input
                type="text"
                data-testid="input-phonetic-search"
                aria-label={isFa ? 'جستجو در متن رونویسی' : 'Search transcript'}
                value={phoneticQuery}
                onChange={(e) => setPhoneticQuery(e.target.value)}
                placeholder={isFa ? 'جستجو در متن...' : 'Search transcript...'}
                className="avp-input h-[26px] w-full ps-7 pe-7 text-xs"
              />
              {phoneticQuery ? (
                <button
                  type="button"
                  onClick={() => setPhoneticQuery('')}
                  aria-label={isFa ? 'پاک کردن جستجو' : 'Clear search'}
                  className="inline-flex items-center justify-center min-w-[24px] min-h-[24px] absolute top-1/2 -translate-y-1/2 end-1 text-[var(--avp-text-muted)] hover:text-[var(--avp-text)] cursor-pointer"
                >
                  <X className="w-3 h-3" strokeWidth={1.75} />
                </button>
              ) : (
                <kbd
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 -translate-y-1/2 end-1.5 inline-flex items-center justify-center h-[18px] px-1 rounded border border-[var(--avp-border)] bg-[var(--avp-surface-secondary)] text-[11px] font-mono text-[var(--avp-text-faint)]"
                >
                  /
                </kbd>
              )}
            </div>

            {phoneticQuery.trim() && (
              <div className="flex items-center gap-0.5 shrink-0">
                <span
                  data-testid="phonetic-search-hit-count"
                  className="text-[11px] avp-bidi-num text-[var(--avp-text-secondary)] px-1"
                >
                  {searchMatchedIds.length > 0
                    ? `${(activeMatchIdx % searchMatchedIds.length) + 1}/${searchMatchedIds.length}`
                    : '0'}
                </span>
                <button
                  type="button"
                  disabled={searchMatchedIds.length === 0}
                  onClick={() => jumpToSearchMatch(activeMatchIdx - 1)}
                  aria-label={isFa ? 'نتیجه قبلی' : 'Previous match'}
                  className="avp-btn-icon avp-btn-icon-sm avp-touch-icon"
                >
                  <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  disabled={searchMatchedIds.length === 0}
                  onClick={() => jumpToSearchMatch(activeMatchIdx + 1)}
                  aria-label={isFa ? 'نتیجه بعدی' : 'Next match'}
                  className="avp-btn-icon avp-btn-icon-sm avp-touch-icon"
                >
                  <ChevronLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
                {searchMatchedIds.length > 0 && (
                  <button
                    type="button"
                    data-testid="btn-select-search-hits"
                    onClick={handleSelectAllSearchHits}
                    className="avp-btn avp-btn-sm avp-btn-tonal min-h-[26px]"
                  >
                    {isFa ? 'انتخاب' : 'Select'}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Compact/Tablet Search Toggle Icon Button (<xl) */}
          <div className="xl:hidden shrink-0">
            <button
              type="button"
              data-testid="btn-toggle-mobile-search"
              aria-expanded={showMobileSearch}
              aria-label={isFa ? 'جستجو در متن' : 'Search transcript'}
              onClick={() => setShowMobileSearch((v) => !v)}
              className={`avp-btn-icon avp-btn-icon-sm min-w-[44px] min-h-[44px] sm:min-w-[28px] sm:min-h-[28px] ${
                showMobileSearch || phoneticQuery.trim() ? 'avp-btn-tonal' : ''
              }`}
            >
              <Search className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Row 2 (<sm) / End (sm+): Layer Segmented + Framed Text Tools + ASR Trigger */}
        <div className="flex items-center justify-between sm:justify-end gap-1.5 shrink-0 w-full sm:w-auto">
          <div
            role="group"
            aria-label={isFa ? 'حالت تعامل واژه' : 'Word interaction mode'}
            className="avp-segmented avp-segmented-sm flex-1 sm:flex-initial min-h-[44px] sm:min-h-[28px] sm:h-[28px] p-[2px]"
          >
            {(['NAVIGATION', 'EDIT'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                data-testid={`btn-word-mode-${mode.toLowerCase()}`}
                onClick={() => onToggleWordInteractionMode?.(mode)}
                aria-pressed={wordInteractionMode === mode}
                title={
                  mode === 'NAVIGATION'
                    ? (isFa ? 'حالت ناوبری — میان‌بر N' : 'Navigation mode — N shortcut')
                    : (isFa ? 'حالت ویرایش — میان‌بر E' : 'Edit mode — E shortcut')
                }
                className="avp-segmented-item flex-1 sm:flex-initial min-h-[44px] sm:min-h-[24px] px-2"
              >
                {mode === 'NAVIGATION'
                  ? (isFa ? 'ناوبری' : 'Navigation')
                  : (isFa ? 'ویرایش' : 'Edit')}
              </button>
            ))}
          </div>
          <div
            role="group"
            aria-label={isFa ? 'لایه متن' : 'Transcript layer'}
            className="avp-segmented avp-segmented-sm flex-1 sm:flex-initial min-h-[44px] sm:min-h-[28px] sm:h-[28px] p-[2px]"
          >
            {layerLabels.map((item) => (
              <button
                key={item.id}
                type="button"
                data-testid={`btn-transcript-layer-${item.id}`}
                onClick={() => setLayer(item.id)}
                aria-pressed={layer === item.id}
                className="avp-segmented-item flex-1 sm:flex-initial min-h-[44px] sm:min-h-[24px] px-2"
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            data-testid="btn-toggle-pause-markers"
            aria-pressed={showInterWordPauses}
            aria-label={isFa ? 'نمایش فاصله و مکث بین کلمات' : 'Show pauses between words'}
            title={isFa ? 'نمایش مکث و سکوت بین کلمات' : 'Show pauses & silences between words'}
            onClick={() => setShowInterWordPauses((v) => !v)}
            className={`inline-flex items-center justify-center gap-1 min-w-[44px] min-h-[44px] sm:min-w-[28px] sm:min-h-[26px] sm:h-[26px] px-2 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors shrink-0 ${
              showInterWordPauses
                ? 'border-[var(--avp-accent)]/40 bg-[var(--avp-accent-soft)] text-[var(--avp-accent-text)] font-semibold'
                : 'border-[var(--avp-border)] bg-[var(--avp-surface-secondary)]/70 text-[var(--avp-text-secondary)] hover:text-[var(--avp-text)] hover:bg-[var(--avp-surface-hover)]'
            }`}
          >
            <Pause className="w-3 h-3" strokeWidth={1.85} aria-hidden="true" />
            <span className="hidden 2xl:inline">{isFa ? 'مکث‌ها' : 'Pauses'}</span>
          </button>

          {wordInteractionMode === 'EDIT' && (
            <>
              <button
                type="button"
                data-testid="btn-delete-selected-words"
                disabled={activeSelectedIds.length === 0}
                onClick={() => onDeleteSelectedWords?.(activeSelectedIds)}
                title={isFa ? 'حذف واژه‌های انتخاب‌شده — Delete' : 'Delete selected words — Delete'}
                className="inline-flex items-center justify-center gap-1 min-w-[44px] min-h-[44px] sm:min-w-[28px] sm:min-h-[26px] sm:h-[26px] px-2 rounded-lg border border-[var(--avp-danger)]/35 bg-[var(--avp-danger-soft)] text-[var(--avp-danger)] text-[11px] font-medium disabled:opacity-40"
              >
                {isFa ? 'حذف انتخاب‌شده' : 'Delete selected'}
              </button>
              {activeSelectedIds.length === 1 && deletedWordTokenIds.includes(activeSelectedIds[0]) && (
                <button
                  type="button"
                  data-testid="btn-restore-selected-word"
                  onClick={() => onRestoreWord?.(activeSelectedIds[0])}
                  className="inline-flex items-center justify-center gap-1 min-w-[44px] min-h-[44px] sm:min-w-[28px] sm:min-h-[26px] sm:h-[26px] px-2 rounded-lg border border-[var(--avp-accent)]/35 bg-[var(--avp-accent-soft)] text-[var(--avp-accent-text)] text-[11px] font-medium"
                >
                  {isFa ? 'بازگردانی' : 'Restore'}
                </button>
              )}
            </>
          )}

          <button
            type="button"
            data-testid="btn-toggle-advanced-text-tools"
            aria-expanded={showAdvancedTools}
            aria-label={isFa ? 'ابزارهای متنی' : 'Text Tools'}
            title={isFa ? 'ابزارهای متنی' : 'Text Tools'}
            onClick={() => setShowAdvancedTools((v) => !v)}
            className={`inline-flex items-center justify-center gap-1 min-w-[44px] min-h-[44px] sm:min-w-[28px] sm:min-h-[26px] sm:h-[26px] px-2 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors shrink-0 ${
              showAdvancedTools
                ? 'border-[var(--avp-accent)]/40 bg-[var(--avp-accent-soft)] text-[var(--avp-accent-text)] font-semibold'
                : 'border-[var(--avp-border)] bg-[var(--avp-surface-secondary)]/70 text-[var(--avp-text-secondary)] hover:text-[var(--avp-text)] hover:bg-[var(--avp-surface-hover)]'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span className="hidden xl:inline">{isFa ? 'ابزارهای متنی' : 'Text Tools'}</span>
            {showAdvancedTools ? (
              <ChevronUp className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            data-testid="btn-run-persian-asr"
            disabled={isTranscribingAsr}
            onClick={onRunPersianAsr}
            aria-label={
              isTranscribingAsr
                ? isFa
                  ? 'در حال رونویسی'
                  : 'Transcribing'
                : isFa
                  ? 'شروع رونویسی (ASR)'
                  : 'Transcribe audio'
            }
            className={`avp-btn avp-btn-sm min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-[26px] sm:h-[26px] shrink-0 ${
              tokens.length === 0 ? 'avp-btn-primary' : 'avp-btn-tonal'
            }`}
          >
            {isTranscribingAsr ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Mic className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span className="hidden sm:inline">
              {isTranscribingAsr
                ? isFa
                  ? 'در حال رونویسی...'
                  : 'Transcribing...'
                : isFa
                  ? 'رونویسی (ASR)'
                  : 'Transcribe'}
            </span>
          </button>
        </div>

        {/* Accessible screen-reader status */}
        <div data-testid="transcript-shahab-status" className="sr-only">
          {shahabRuntimeStatus?.available || companionHealth?.runtime?.available || hasBrowserInstalledModel
            ? isFa
              ? 'موتور فارسی محلی آماده'
              : 'Local Persian ASR Ready'
            : isCheckingCompanion
              ? isFa
                ? 'بررسی موتور محلی...'
                : 'Checking local ASR...'
              : isFa
                ? 'موتور محلی نصب نشده'
                : 'Local ASR Not Installed'}
        </div>
      </div>

      {/* Collapsible Compact/Tablet Search Row (<xl, toggled via search icon) */}
      {showMobileSearch && (
        <div className="xl:hidden px-3 py-1.5 border-b border-[var(--avp-border)] bg-[var(--avp-surface-secondary)] flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search
              className="w-3.5 h-3.5 text-[var(--avp-text-faint)] absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <input
              type="text"
              aria-label={isFa ? 'جستجو در متن رونویسی' : 'Search transcript'}
              value={phoneticQuery}
              onChange={(e) => setPhoneticQuery(e.target.value)}
              placeholder={isFa ? 'جستجو در متن...' : 'Search transcript...'}
              className="avp-input min-h-[44px] sm:min-h-[28px] sm:h-7 w-full ps-8 pe-11 text-xs"
            />
            {phoneticQuery && (
              <button
                type="button"
                onClick={() => setPhoneticQuery('')}
                aria-label={isFa ? 'پاک کردن جستجو' : 'Clear search'}
                className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] sm:min-w-[24px] sm:min-h-[24px] absolute top-1/2 -translate-y-1/2 end-0.5 text-[var(--avp-text-muted)] hover:text-[var(--avp-text)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Contextual Advanced Text Tools Popover (Tier 3 Layering on Desktop: zero vertical layout shift on transcript stream) */}
      {showAdvancedTools && (
        <div
          data-testid="transcript-advanced-tools-popover"
          className="px-4 py-2.5 border-b border-[var(--avp-border)] bg-[var(--avp-surface-floating)] lg:bg-[var(--avp-surface-floating)]/98 lg:backdrop-blur-xs lg:absolute lg:top-[38px] lg:inset-x-0 lg:z-[var(--avp-z-popover)] lg:shadow-[var(--avp-shadow-md)] lg:max-h-[420px] lg:overflow-y-auto space-y-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="btn-toggle-forced-align"
              onClick={() => setShowForcedAlignDrawer((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-surface-hover)] text-[var(--avp-text)] cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[var(--avp-warning)]" />
              <span>{isFa ? 'هم‌ترازی با متن (Forced Align)' : 'Forced Align'}</span>
            </button>

            <button
              type="button"
              data-testid="btn-toggle-script-diff"
              onClick={() => setShowScriptDiffDrawer((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-surface-hover)] text-[var(--avp-text)] cursor-pointer"
            >
              <FileDiff className="w-3.5 h-3.5 text-[var(--avp-accent)]" />
              <span>{isFa ? 'تطبیق متن مرجع (Script Diff)' : 'Script Diff'}</span>
            </button>

            {onRestoreProsodicPunctuation && (
              <button
                type="button"
                data-testid="btn-restore-punctuation"
                onClick={onRestoreProsodicPunctuation}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-surface-hover)] cursor-pointer"
              >
                <BookOpenCheck className="w-3.5 h-3.5" />
                <span>{isFa ? 'علائم سجاوندی' : 'Punctuation'}</span>
              </button>
            )}

            {onConvertColloquialToFormal && (
              <button
                type="button"
                data-testid="btn-formalize-colloquial"
                onClick={onConvertColloquialToFormal}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-surface-hover)] cursor-pointer"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>{isFa ? 'محاوره به معیار' : 'Formalize'}</span>
              </button>
            )}

            {onNormalizeNumbersAndCompounds && (
              <button
                type="button"
                data-testid="btn-normalize-numbers-compounds"
                onClick={onNormalizeNumbersAndCompounds}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-surface-hover)] cursor-pointer"
              >
                <Hash className="w-3.5 h-3.5" />
                <span>{isFa ? 'اعداد و نیم‌فاصله' : 'Normalize'}</span>
              </button>
            )}

            {onOptimizeTrilingualAsr && (
              <button
                type="button"
                data-testid="btn-optimize-trilingual-asr"
                onClick={() =>
                  onOptimizeTrilingualAsr(
                    englishRenderMode === 'LATIN_TECHNICAL'
                      ? 'PERSIAN_TRANSLITERATED'
                      : 'LATIN_TECHNICAL',
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-surface-hover)] cursor-pointer"
              >
                <span>
                  {isFa ? 'سه‌زبانه' : 'Trilingual'} ({trilingualStats.englishCount} EN)
                </span>
              </button>
            )}

            <button
              type="button"
              data-testid="btn-toggle-prosody-lexicon"
              onClick={() => setShowProsodyLexiconDrawer((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-surface-hover)] cursor-pointer"
            >
              <ListTree className="w-3.5 h-3.5" />
              <span>{isFa ? 'فصل‌بندی و واژگان' : 'Chapters & Lexicon'}</span>
            </button>

            <button
              type="button"
              data-testid="btn-toggle-srt-preview"
              onClick={() => setSubtitlePreviewMode((m) => (m === 'none' ? 'srt' : 'none'))}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-surface-hover)] cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>SRT / VTT / TextGrid</span>
            </button>

            <button
              type="button"
              onClick={() => setShowAdvancedTools(false)}
              aria-label={isFa ? 'بستن ابزارهای متنی' : 'Close text tools'}
              className="ms-auto avp-btn-icon avp-btn-icon-sm"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>

          {showForcedAlignDrawer && (
            <form
              onSubmit={handleExecuteForcedAlign}
              className="p-3 rounded-xl border border-[var(--avp-border)] bg-[var(--avp-surface)] space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="input-forced-align-script"
                  className="font-semibold text-[var(--avp-text)]"
                >
                  {isFa ? 'هم‌ترازی متن دلخواه با صوت (Forced Align)' : 'Forced Text-to-Audio Alignment'}
                </label>
                <div className="flex items-center gap-1.5">
                  <label htmlFor="forced-align-track-select" className="sr-only">
                    {isFa ? 'انتخاب ترک هم‌ترازی' : 'Select alignment track'}
                  </label>
                  <select
                    id="forced-align-track-select"
                    value={forcedAlignTrackId}
                    onChange={(e) => setForcedAlignTrackId(e.target.value)}
                    className="avp-select min-h-[44px] sm:min-h-[28px] px-2 text-xs"
                  >
                    {tracks.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <textarea
                id="input-forced-align-script"
                ref={forcedAlignInputRef}
                data-testid="input-forced-align-script"
                rows={3}
                value={customScriptText}
                onChange={(e) => setCustomScriptText(e.target.value)}
                dir="auto"
                className="w-full rounded-lg border border-[var(--avp-border)] bg-[var(--avp-surface-secondary)] p-2.5 text-xs"
              />
              {forcedAlignError && <p className="text-[var(--avp-danger)]">{forcedAlignError}</p>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowForcedAlignDrawer(false)}
                  className="avp-btn avp-btn-outline min-h-[44px] sm:min-h-[28px]"
                >
                  {isFa ? 'بستن' : 'Close'}
                </button>
                <button
                  type="submit"
                  data-testid="btn-apply-forced-align"
                  className="avp-btn avp-btn-primary min-h-[44px] sm:min-h-[28px]"
                >
                  {isFa ? 'اجرای هم‌ترازی' : 'Run Forced Align'}
                </button>
              </div>
            </form>
          )}

          {showScriptDiffDrawer && (
            <div
              data-testid="script-diff-drawer"
              className="p-3 rounded-xl border border-[var(--avp-border)] bg-[var(--avp-surface)] space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="input-reference-script" className="font-semibold">
                  {isFa ? 'مقایسه با متن مرجع' : 'Reference Script Diff'}
                </label>
                {scriptDiffReport && (
                  <span data-testid="script-diff-extra-count" className="text-[11px] font-mono">
                    {scriptDiffReport.extraSpokenTokenIds.length} {isFa ? 'واژه اضافه' : 'extra'}
                  </span>
                )}
              </div>
              <textarea
                id="input-reference-script"
                data-testid="input-reference-script"
                rows={2}
                value={referenceBookScript}
                onChange={(e) => setReferenceBookScript(e.target.value)}
                dir="auto"
                className="w-full rounded-lg border border-[var(--avp-border)] bg-[var(--avp-surface-secondary)] p-2 text-xs"
              />
              {scriptDiffReport && scriptDiffReport.extraSpokenTokenIds.length > 0 && (
                <button
                  type="button"
                  data-testid="btn-select-script-extras"
                  onClick={() => {
                    setSelectedTokenIds(scriptDiffReport.extraSpokenTokenIds);
                    const firstTok = tokens.find(
                      (t) => t.id === scriptDiffReport.extraSpokenTokenIds[0],
                    );
                    if (firstTok) onSeekSec(flicksToSeconds(firstTok.range?.startFlicks ?? 0));
                  }}
                  className="avp-btn avp-btn-sm avp-btn-secondary min-h-[44px] sm:min-h-[28px]"
                >
                  {isFa ? 'انتخاب واژه‌های اضافه' : 'Select Extra Spoken Words'}
                </button>
              )}
            </div>
          )}

          {showProsodyLexiconDrawer && (
            <div
              data-testid="prosody-lexicon-drawer"
              className="p-3 rounded-xl border border-[var(--avp-border)] bg-[var(--avp-surface)] space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="input-custom-lexicon" className="font-semibold">
                  {isFa ? 'واژه‌نامه اختصاصی و فصل‌ها' : 'Custom Lexicon & Chapters'}
                </label>
                {onApplyCustomLexicon && (
                  <button
                    type="button"
                    data-testid="btn-apply-custom-lexicon"
                    onClick={() => onApplyCustomLexicon(customLexiconInput)}
                    className="avp-btn avp-btn-primary avp-btn-sm min-h-[44px] sm:min-h-[28px]"
                  >
                    {isFa ? 'اعمال واژگان' : 'Apply Lexicon'}
                  </button>
                )}
              </div>
              <input
                id="input-custom-lexicon"
                type="text"
                data-testid="input-custom-lexicon"
                value={customLexiconInput}
                onChange={(e) => setCustomLexiconInput(e.target.value)}
                dir="auto"
                className="avp-input min-h-[44px] sm:min-h-[30px] w-full text-xs"
              />
              {prosodyAndChaptersReport && prosodyAndChaptersReport.chapters.length > 0 && (
                <div data-testid="chapter-markers-list" className="flex flex-wrap gap-1.5">
                  {prosodyAndChaptersReport.chapters.map((ch) => {
                    const chapterStartSec = flicksToSeconds(ch.range.start);
                    return (
                      <button
                        key={ch.chapterIndex}
                        type="button"
                        data-testid={`btn-seek-chapter-${ch.chapterIndex}`}
                        onClick={() => onSeekSec(chapterStartSec)}
                        className="px-2 py-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface-secondary)] text-[11px] cursor-pointer"
                      >
                        {ch.suggestedTitleFa} ({ch.startTimestampFormatted})
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {subtitlePreviewMode !== 'none' && (
            <div
              data-testid="subtitle-export-drawer"
              className="p-3 rounded-xl border border-[var(--avp-border)] bg-[var(--avp-surface)] space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  {(['srt', 'vtt', 'textgrid'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      data-testid={m === 'textgrid' ? 'btn-preview-textgrid' : undefined}
                      onClick={() => setSubtitlePreviewMode(m)}
                      className={`px-2 py-1 rounded-md text-[11px] font-mono uppercase cursor-pointer ${
                        subtitlePreviewMode === m
                          ? 'bg-[var(--avp-accent)] text-white'
                          : 'border border-[var(--avp-border)]'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="btn-download-srt"
                    onClick={() => handleDownloadSubtitleFile('srt')}
                    className="px-2 py-1 rounded-md border border-[var(--avp-border)] text-[11px] cursor-pointer"
                  >
                    SRT
                  </button>
                  <button
                    type="button"
                    data-testid="btn-download-vtt"
                    onClick={() => handleDownloadSubtitleFile('vtt')}
                    className="px-2 py-1 rounded-md border border-[var(--avp-border)] text-[11px] cursor-pointer"
                  >
                    VTT
                  </button>
                  <button
                    type="button"
                    data-testid="btn-download-textgrid"
                    onClick={() => handleDownloadSubtitleFile('textgrid')}
                    className="px-2 py-1 rounded-md border border-[var(--avp-border)] text-[11px] cursor-pointer"
                  >
                    TextGrid
                  </button>
                </div>
              </div>
              <pre
                data-testid="subtitle-preview-text"
                dir="ltr"
                className="max-h-32 overflow-y-auto p-2 rounded-lg bg-[var(--avp-surface-secondary)] font-mono text-[11px]"
              >
                {subtitlePreviewContent}
              </pre>
            </div>
          )}
        </div>
      )}

      {/* Contextual Word Selection Action Bar (Clear Separation: Text-Only Edit vs Audio Deletion) */}
      {activeSelectedIds.length > 0 && (
        <div
          data-testid="transcript-word-edit-bar"
          className="px-4 py-2.5 border-b border-[var(--avp-border)] bg-[var(--avp-accent-soft)]/70 space-y-2 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-bold text-[var(--avp-accent-text)]">
                {activeSelectedIds.length} {isFa ? 'واژه انتخاب‌شده' : 'word(s) selected'}
              </span>
              {validatedSelectedAudioRange && (
                <span dir="ltr" className="font-mono text-[11px] text-[var(--avp-text-secondary)]">
                  {validatedSelectedAudioRange.startSec.toFixed(2)}s –{' '}
                  {validatedSelectedAudioRange.endSec.toFixed(2)}s (Δ{' '}
                  {validatedSelectedAudioRange.durationSec.toFixed(2)}s)
                </span>
              )}
              {syncSafetyDecision?.mode === 'in-place-room-tone-suppression' && (
                <span className="text-[11px] text-[var(--avp-warning)] font-medium">
                  · {isFa ? 'پیشنهاد حفظ سینک: Room Tone' : 'Sync-Safe: Room Tone'}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Preview Selected Words Audio */}
              {onPlaySelectionRange && validatedSelectedAudioRange && (
                <button
                  type="button"
                  data-testid="btn-preview-selected-words"
                  onClick={handlePreviewSelectedWords}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-surface-hover)] text-[var(--avp-text)] font-medium cursor-pointer"
                >
                  <Play className="w-3 h-3 text-[var(--avp-accent)]" aria-hidden="true" />
                  <span>{isFa ? 'پخش انتخاب' : 'Play Selection'}</span>
                </button>
              )}

              {/* Action 1: Text-Only Correction (Explicitly does NOT modify audio) */}
              {activeSelectedIds.length === 1 && (
                <button
                  type="button"
                  data-testid="btn-edit-word-spelling"
                  onClick={handleStartEditSingleWord}
                  title={
                    isFa
                      ? 'اصلاح املای کلمه فقط در متن رونویسی — هیچ تغییری در فایل صوتی ایجاد نمی‌شود'
                      : 'Edit transcript text only — does not alter audio'
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-surface-hover)] text-[var(--avp-text)] font-medium cursor-pointer"
                >
                  <Edit3 className="w-3 h-3 text-[var(--avp-accent)]" aria-hidden="true" />
                  <span>{isFa ? 'اصلاح متن (بدون تغییر صوت)' : 'Edit Text Only'}</span>
                </button>
              )}

              {/* Action 2: Audio Range Deletion (Non-destructive Ripple Cut) */}
              <button
                type="button"
                data-testid="btn-cut-selected-words"
                onClick={() => handleApplyCut()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--avp-danger)] hover:opacity-90 text-white font-semibold cursor-pointer"
              >
                <Scissors className="w-3 h-3" aria-hidden="true" />
                <span>{isFa ? 'حذف از صوت' : 'Delete Audio'}</span>
              </button>

              <button
                type="button"
                data-testid="btn-roomtone-cut-words"
                onClick={() => handleApplyCut('in-place-room-tone-suppression')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--avp-accent)]/40 bg-[var(--avp-surface)] text-[var(--avp-accent-text)] font-medium cursor-pointer"
              >
                <VolumeX className="w-3 h-3" aria-hidden="true" />
                <span>{isFa ? 'Room Tone درجا' : 'Room Tone'}</span>
              </button>

              {onRedactSelectedWords && (
                <button
                  type="button"
                  data-testid="btn-redact-bleep-words"
                  onClick={() => {
                    if (onRedactSelectedWords(activeSelectedIds, 'BROADCAST_BLEEP_1KHZ') !== false) {
                      setSelectedTokenIds([]);
                    }
                  }}
                  title={isFa ? 'بوق سانسور ۱ کیلوهرتز' : '1kHz Bleep Redaction'}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] text-[var(--avp-text-secondary)] cursor-pointer"
                >
                  <ShieldAlert className="w-3 h-3 text-[var(--avp-warning)]" aria-hidden="true" />
                  <span>{isFa ? 'بوق' : 'Bleep'}</span>
                </button>
              )}

              {onWsolaTimeStretchSelectedWords && (
                <button
                  type="button"
                  data-testid="btn-wsola-fast-words"
                  onClick={() => {
                    if (onWsolaTimeStretchSelectedWords(activeSelectedIds, 1.2) !== false) {
                      setSelectedTokenIds([]);
                    }
                  }}
                  title={isFa ? 'تند کردن گفتار انتخابی (WSOLA)' : 'Speed up selection (WSOLA)'}
                  className="hidden xl:inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] text-[var(--avp-text-secondary)] cursor-pointer"
                >
                  <Gauge className="w-3 h-3" aria-hidden="true" />
                  <span>1.2x</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setSelectedTokenIds([]);
                  setEditingTokenId(null);
                  onSyncTimelineSelection?.(null);
                }}
                aria-label={isFa ? 'لغو انتخاب واژه‌ها' : 'Clear word selection'}
                className="p-1 rounded-md text-[var(--avp-text-secondary)] hover:text-[var(--avp-text)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Inline Text-Only Spelling Correction Form */}
          {editingTokenId && (
            <form
              onSubmit={handleSaveSingleWordEdit}
              className="flex items-center gap-2 pt-1.5 border-t border-[var(--avp-border)]"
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
                value={editingTextValue}
                onChange={(e) => setEditingTextValue(e.target.value)}
                dir="auto"
                className="flex-1 max-w-xs px-2.5 py-1 min-h-[44px] sm:min-h-[28px] rounded-lg border border-[var(--avp-accent)] bg-[var(--avp-surface)] text-xs text-[var(--avp-text)]"
              />
              <button
                type="submit"
                data-testid="btn-save-word-text"
                className="avp-btn avp-btn-primary avp-btn-sm min-h-[44px] sm:min-h-[28px]"
              >
                {isFa ? 'ذخیره متن' : 'Save Text'}
              </button>
            </form>
          )}
        </div>
      )}

      {/* Honest Inline ASR Status / Unavailability Panel */}
      {asrInlineFeedback && (
        <div
          role={asrInlineFeedback.kind === 'SUCCESS' ? 'status' : 'alert'}
          data-testid="transcript-asr-inline-panel"
          className={`px-4 py-3 border-b border-[var(--avp-border)] text-xs space-y-2 ${
            asrInlineFeedback.kind === 'SUCCESS'
              ? 'bg-[var(--avp-accent-soft)]/60 text-[var(--avp-text)]'
              : 'bg-[var(--avp-warning-soft)]/70 text-[var(--avp-text)]'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                {asrInlineFeedback.kind === 'SUCCESS' ? (
                  <Check className="w-3.5 h-3.5 shrink-0 text-[var(--avp-accent)]" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[var(--avp-warning)]" aria-hidden="true" />
                )}
                <span>{asrInlineFeedback.titleFa}</span>
              </div>
              <p className="text-[11px] text-[var(--avp-text-secondary)] leading-relaxed">
                {asrInlineFeedback.messageFa}
              </p>
            </div>
            {onDismissAsrInlineFeedback && (
              <button
                type="button"
                onClick={onDismissAsrInlineFeedback}
                aria-label={isFa ? 'بستن پیام' : 'Dismiss notice'}
                className="p-1 rounded-md text-[var(--avp-text-secondary)] hover:text-[var(--avp-text)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {asrInlineFeedback.kind !== 'SUCCESS' && (
            <div className="flex flex-wrap items-center gap-2">
              {cloudAsrConfigured &&
                onRunCloudGeminiAsr &&
                asrInlineFeedback.kind !== 'READ_ONLY' &&
                asrInlineFeedback.kind !== 'AUDIO_MISSING' && (
                  <button
                    type="button"
                    data-testid="btn-inline-cloud-gemini-asr"
                    disabled={isTranscribingAsr}
                    onClick={onRunCloudGeminiAsr}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--avp-accent)] text-white font-semibold text-xs hover:bg-[var(--avp-accent-hover)] disabled:opacity-50 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {executionMode === 'CLOUD'
                        ? isFa
                          ? 'اجرای Gemini ASR'
                          : 'Run Gemini ASR'
                        : isFa
                          ? 'تشخیص با Gemini ASR (انتقال صریح به ابری)'
                          : 'Use Gemini ASR (Opt-In Cloud)'}
                    </span>
                  </button>
                )}

              {asrInlineFeedback.kind === 'CLOUD_UNCONFIGURED' && onSwitchToLocalExecutionMode && (
                <button
                  type="button"
                  data-testid="btn-inline-switch-local"
                  onClick={onSwitchToLocalExecutionMode}
                  className="px-2.5 py-1.5 rounded-lg bg-[var(--avp-accent)] text-white font-semibold text-xs cursor-pointer"
                >
                  {isFa ? 'تغییر به حالت محلی' : 'Switch to Local'}
                </button>
              )}

              {onRunAcousticSegmentation &&
                asrInlineFeedback.kind !== 'READ_ONLY' &&
                asrInlineFeedback.kind !== 'AUDIO_MISSING' && (
                  <button
                    type="button"
                    data-testid="btn-run-acoustic-segmentation"
                    disabled={isTranscribingAsr}
                    onClick={onRunAcousticSegmentation}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--avp-border)] bg-[var(--avp-surface)] text-[var(--avp-text)] font-medium text-xs cursor-pointer"
                  >
                    <Wand2 className="w-3.5 h-3.5 text-[var(--avp-accent)]" />
                    <span>{isFa ? 'بخش‌بندی زمانی بدون تشخیص کلمه' : 'Acoustic Segmentation'}</span>
                  </button>
                )}

              {asrInlineFeedback.kind !== 'READ_ONLY' && asrInlineFeedback.kind !== 'AUDIO_MISSING' && (
                <button
                  type="button"
                  data-testid="btn-inline-open-forced-align"
                  onClick={openForcedAlignDrawer}
                  className="px-2.5 py-1.5 rounded-lg border border-[var(--avp-border)] bg-[var(--avp-surface)] text-[var(--avp-text)] text-xs cursor-pointer"
                >
                  {isFa ? 'هم‌ترازی با متن دلخواه' : 'Forced Align'}
                </button>
              )}

              {(asrInlineFeedback.kind === 'MODEL_NOT_INSTALLED' ||
                asrInlineFeedback.kind === 'INFERENCE_ERROR') &&
                onInstallBrowserPersianModel && (
                  <button
                    type="button"
                    data-testid="btn-inline-install-browser-persian-model"
                    disabled={isInstallingBrowserModel || isTranscribingAsr}
                    onClick={() => onInstallBrowserPersianModel(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--avp-accent)] text-white font-semibold text-xs disabled:opacity-50 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {isInstallingBrowserModel
                        ? `${browserModelInstallPct ?? 0}%`
                        : isFa
                          ? 'نصب مدل فارسی مرورگر (آفلاین)'
                          : 'Install Local Browser Model'}
                    </span>
                  </button>
                )}

              {asrInlineFeedback.kind === 'MODEL_NOT_INSTALLED' && onOpenLocalModelInstaller && (
                <button
                  type="button"
                  data-testid="btn-inline-open-model-modal"
                  onClick={onOpenLocalModelInstaller}
                  className="px-2.5 py-1.5 rounded-lg border border-[var(--avp-border)] bg-[var(--avp-surface)] text-[var(--avp-text-secondary)] text-xs cursor-pointer"
                >
                  {isFa ? 'ورود دستی فایل مدل (.onnx)' : 'Load Local .onnx Model'}
                </button>
              )}

              {onRetryCompanionConnection && (
                <button
                  type="button"
                  data-testid="btn-inline-retry-companion"
                  onClick={onRetryCompanionConnection}
                  className="px-2.5 py-1.5 rounded-lg border border-[var(--avp-border)] bg-[var(--avp-surface)] text-[var(--avp-text-secondary)] text-xs cursor-pointer"
                >
                  {isFa ? 'بررسی مجدد موتور محلی' : 'Retry Local Engine'}
                </button>
              )}

              {companionHealth && onInstallNativeCompanionEngine && (
                <button
                  type="button"
                  data-testid="btn-inline-install-native-asr"
                  disabled={isInstallingNativeAsr}
                  onClick={onInstallNativeCompanionEngine}
                  className="px-2.5 py-1.5 rounded-lg border border-[var(--avp-accent)]/40 bg-[var(--avp-accent-soft)] text-[var(--avp-accent-text)] font-medium text-xs cursor-pointer"
                >
                  {isFa ? 'نصب موتور بومی شهاب' : 'Install Native Engine'}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* High-Scale Pagination Header (only shown for >1,500 words) */}
      {isWindowed && (
        <div className="px-4 py-1.5 border-b border-[var(--avp-border)] bg-[var(--avp-surface-secondary)] flex items-center justify-between text-[11px] text-[var(--avp-text-secondary)]">
          <span>
            {isFa
              ? `نمایش واژه‌های ${visibleSliceStart + 1} تا ${Math.min(tokens.length, visibleSliceStart + HIGH_SCALE_PAGE_SIZE)} از ${tokens.length}`
              : `Showing words ${visibleSliceStart + 1}–${Math.min(tokens.length, visibleSliceStart + HIGH_SCALE_PAGE_SIZE)} of ${tokens.length}`}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={windowPage === 0}
              onClick={() => setWindowPage((p) => Math.max(0, p - 1))}
              className="px-2 py-0.5 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] disabled:opacity-40 cursor-pointer"
            >
              {isFa ? 'قبلی' : 'Prev'}
            </button>
            <span className="font-mono px-1.5">
              {windowPage + 1}/{totalPages}
            </span>
            <button
              type="button"
              disabled={windowPage >= totalPages - 1}
              onClick={() => setWindowPage((p) => Math.min(totalPages - 1, p + 1))}
              className="px-2 py-0.5 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] disabled:opacity-40 cursor-pointer"
            >
              {isFa ? 'بعدی' : 'Next'}
            </button>
          </div>
        </div>
      )}

      {/* Editorial Word Stream Body — Speaker-Gutter Reading Surface */}
      <div
        ref={streamContainerRef}
        data-testid="transcript-word-stream"
        className="flex-1 px-4 sm:px-6 py-4 min-h-[240px] overflow-y-auto bg-[var(--avp-surface)] avp-transcript-body"
      >
        {tokens.length === 0 ? (
          <div className="py-10 text-center space-y-3">
            <p className="text-sm font-semibold text-[var(--avp-text)]">
              {isFa
                ? 'هنوز رونویسی برای این فایل تولید نشده است'
                : 'No transcript has been generated for this audio yet'}
            </p>
            <p className="text-xs text-[var(--avp-text-muted)] max-w-md mx-auto">
              {isFa
                ? 'می‌توانید رونویسی محلی یا بخش‌بندی صوتی را اجرا کنید یا متن آماده را با صوت هم‌تراز نمایید.'
                : 'Run local speech transcription, acoustic segmentation, or forced alignment with an existing script.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                data-testid="btn-empty-run-persian-asr"
                disabled={isTranscribingAsr || isInstallingBrowserModel}
                onClick={onRunPersianAsr}
                className="avp-btn avp-btn-primary"
              >
                <Mic className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>{isFa ? 'شروع رونویسی (ASR)' : 'Start Transcription'}</span>
              </button>

              {onRunAcousticSegmentation && (
                <button
                  type="button"
                  data-testid="btn-empty-acoustic-segment"
                  disabled={isTranscribingAsr}
                  onClick={onRunAcousticSegmentation}
                  className="avp-btn avp-btn-outline"
                >
                  <Wand2 className="w-3.5 h-3.5 text-[var(--avp-accent)]" strokeWidth={1.75} />
                  <span>{isFa ? 'بخش‌بندی زمانی' : 'Acoustic Segments'}</span>
                </button>
              )}

              <button
                type="button"
                data-testid="btn-empty-forced-align"
                onClick={openForcedAlignDrawer}
                className="avp-btn avp-btn-outline"
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--avp-warning)]" strokeWidth={1.75} />
                <span>{isFa ? 'هم‌ترازی متن دلخواه' : 'Forced Align'}</span>
              </button>

              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--avp-border)] bg-[var(--avp-surface-secondary)] text-[11px] text-[var(--avp-text-secondary)]">
                <span>
                  {isFa
                    ? 'راهنما: پس از رونویسی، با کلیک روی هر واژه می‌توانید صدا را پرش دهید یا متن و برش غیرمخرب بسازید.'
                    : 'Tip: Once transcribed, click any word to seek audio, edit spelling safely, or apply non-destructive cuts.'}
                </span>
              </div>
              {onLoadAndTranscribeSamplePersianAudio &&
                (shahabRuntimeStatus?.available ||
                  companionHealth?.runtime?.available ||
                  hasBrowserInstalledModel) && (
                  <button
                    type="button"
                    data-testid="btn-empty-test-sample-persian"
                    onClick={onLoadAndTranscribeSamplePersianAudio}
                    className="avp-btn avp-btn-tonal min-h-[44px] sm:min-h-[32px]"
                  >
                    {isFa ? 'تست با نمونه فارسی' : 'Test Persian Sample'}
                  </button>
                )}
            </div>
          </div>
        ) : (
          <div className="w-full divide-y divide-[var(--avp-border-subtle)]">
            {speakerTurns.map((turn) => {
              const isTurnActive = turn.items.some(
                (it) => it.globalIdx === activePlayheadTokenIndex,
              );
              const isTurnGapActive =
                activeGap !== null &&
                turn.items.some(
                  (it) =>
                    it.tok.id === activeGap.beforeTokenId ||
                    it.tok.id === activeGap.afterTokenId,
                );
              let turnEndSec = turn.startSec + 0.5;
              if (turn.items.length > 0) {
                let maxEndFlicks = 0;
                for (const it of turn.items) {
                  const ef = it.tok.range?.endFlicks ?? 0;
                  if (ef > maxEndFlicks) maxEndFlicks = ef;
                }
                if (maxEndFlicks > 0) {
                  turnEndSec = flicksToSeconds(maxEndFlicks);
                }
              }
              const turnDurSec = Math.max(0.1, turnEndSec - turn.startSec);
              const turnTokenIds = turn.items.map((it) => it.tok.id);
              const isEntireTurnSelected =
                turnTokenIds.length > 0 && turnTokenIds.every((id) => selectedIdSet.has(id));
              const turnJoinedText = turn.items.map((it) => it.textValue).join(' ');
              const turnDir = detectContentDirection(turnJoinedText, isFa ? 'rtl' : 'ltr');
              const turnLang = detectContentLang(turnJoinedText);
              const isTurnRtl = turnDir === 'rtl';
              const trailingGap = showInterWordPauses ? turn.trailingGap : null;

              return (
                <div
                  key={turn.key}
                  className={`group/turn grid grid-cols-[1fr_auto] sm:grid-cols-[94px_1fr_auto] gap-x-2 gap-y-1.5 sm:gap-x-3 py-2.5 px-2 -mx-2 rounded-lg transition-colors items-start ${
                    isTurnActive || isTurnGapActive
                      ? 'bg-[var(--avp-accent-soft)]/30'
                      : 'hover:bg-[var(--avp-surface-secondary)]/45'
                  }`}
                >
                  {/* Column 1 (Right in RTL — 94px Speaker Gutter; shares top row with actions on mobile) */}
                  <button
                    type="button"
                    data-testid="transcript-speaker-turn"
                    onClick={() => onSeekSec(turn.startSec)}
                    title={
                      isFa
                        ? `پرش به ${turn.speakerLabel} (${turn.startSec.toFixed(1)}s)`
                        : `Seek to ${turn.speakerLabel} (${turn.startSec.toFixed(1)}s)`
                    }
                    className={`col-start-1 row-start-1 sm:col-start-1 sm:row-start-1 flex sm:flex-col items-center sm:items-start gap-2 sm:gap-1 select-none min-h-[44px] sm:min-h-[28px] pt-0.5 ps-2 border-s-2 text-start cursor-pointer transition-colors ${
                      turn.isSecondaryTrack
                        ? 'border-s-[var(--avp-track-guest)]'
                        : 'border-s-[var(--avp-track-host)]'
                    }`}
                  >
                    <span
                      dir={detectContentDirection(turn.speakerLabel, isFa ? 'rtl' : 'ltr')}
                      className={`inline-flex items-center gap-1 text-xs font-bold truncate max-w-full ${
                        turn.isSecondaryTrack
                          ? 'text-[var(--avp-track-guest)]'
                          : 'text-[var(--avp-accent-text)]'
                      }`}
                    >
                      <bdi>{turn.speakerLabel}</bdi>
                    </span>
                    {showTimestamps && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[var(--avp-surface-secondary)]/80 group-hover/turn:bg-[var(--avp-accent-soft)]/60 transition-colors">
                        <Play
                          className="w-2.5 h-2.5 opacity-75 group-hover/turn:opacity-100 text-[var(--avp-accent-text)] transition-opacity shrink-0 fill-current"
                          strokeWidth={2}
                          aria-hidden="true"
                        />
                        <bdi
                          dir="ltr"
                          className="avp-bidi-num text-[11px] text-[var(--avp-text-muted)] group-hover/turn:text-[var(--avp-text)]"
                        >
                          {formatStudioTimecode(turn.startSec, timecodeFormat, persianDigits)}
                        </bdi>
                      </span>
                    )}
                  </button>

                  {/* Column 2 (Center — Full-width row 2 on mobile, Center col on desktop) */}
                  <div
                    dir={turnDir}
                    lang={turnLang}
                    className="col-span-2 row-start-2 sm:col-span-1 sm:col-start-2 sm:row-start-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-2 max-w-[74ch]"
                  >
                    {turn.items.map(({ tok, globalIdx, textValue, precedingGap: rawGap }) => {
                      const precedingGap = showInterWordPauses ? rawGap : null;
                      const isWordActive = globalIdx === activePlayheadTokenIndex;
                      const isWordPast =
                        hasPlaybackAdvanced &&
                        !isWordActive &&
                        (tok.range?.endFlicks ?? 0) <= playheadFlicks;
                      const isGapActive =
                        precedingGap !== null &&
                        activeGap !== null &&
                        activeGap.beforeTokenId === precedingGap.beforeTokenId &&
                        activeGap.afterTokenId === precedingGap.afterTokenId;
                      const isGapSelected =
                        precedingGap !== null &&
                        timelineSelection !== null &&
                        activeSelectedIds.length === 0 &&
                        Math.abs(timelineSelection.startSec - precedingGap.startSec) < 0.025 &&
                        Math.abs(timelineSelection.endSec - precedingGap.endSec) < 0.025;

                      return (
                        <React.Fragment key={tok.id}>
                          {precedingGap && (
                            <TranscriptGapItem
                              gap={precedingGap}
                              isFa={isFa}
                              persianDigits={persianDigits}
                              isActivePause={isGapActive}
                              isSelectedGap={isGapSelected}
                              activeProgressPct={isGapActive ? activeGapProgressPct : 0}
                              isRtl={isTurnRtl}
                              onSelectGap={handleGapClick}
                            />
                          )}
                          <TranscriptWordItem
                            tok={tok}
                            index={globalIdx}
                            textValue={textValue}
                            showLanguageBadge={layer === 'original'}
                            isActivePlayhead={isWordActive}
                            isSpokenPast={isWordPast}
                            activeProgressPct={isWordActive ? activeWordProgressPct : 0}
                            isRtl={isTurnRtl}
                            isSelected={selectedIdSet.has(tok.id)}
                            isInTimelineSelection={timelineSelectedTokenIdSet.has(tok.id)}
                            isDeleted={deletedWordTokenIds.includes(tok.id)}
                            isSearchHit={searchMatchedTokenIdSet.has(tok.id)}
                            isCurrentSearchMatch={currentSearchMatchId === tok.id}
                            onWordClick={handleWordClick}
                            onWordDoubleClick={handleWordDoubleClick}
                            onWordKeyDown={handleWordKeyDown}
                          />
                        </React.Fragment>
                      );
                    })}
                    {trailingGap && (
                      <TranscriptGapItem
                        gap={trailingGap}
                        isFa={isFa}
                        persianDigits={persianDigits}
                        isActivePause={
                          activeGap !== null &&
                          activeGap.beforeTokenId === null &&
                          activeGap.afterTokenId === trailingGap.afterTokenId
                        }
                        isSelectedGap={
                          timelineSelection !== null &&
                          activeSelectedIds.length === 0 &&
                          Math.abs(timelineSelection.startSec - trailingGap.startSec) < 0.025 &&
                          Math.abs(timelineSelection.endSec - trailingGap.endSec) < 0.025
                        }
                        activeProgressPct={
                          activeGap !== null &&
                          activeGap.beforeTokenId === null &&
                          activeGap.afterTokenId === trailingGap.afterTokenId
                            ? activeGapProgressPct
                            : 0
                        }
                        isRtl={isTurnRtl}
                        onSelectGap={handleGapClick}
                      />
                    )}
                  </div>

                  {/* Column 3 (Left/End — Top-row compact with speaker on mobile, Auto-Sized Axis on desktop) */}
                  <div className="col-start-2 row-start-1 sm:col-start-3 sm:row-start-1 justify-self-end flex items-center justify-end gap-1 self-center sm:border-s border-[var(--avp-border-subtle)] sm:ps-2 shrink-0">
                    {onPlaySelectionRange && (
                      <button
                        type="button"
                        onClick={() =>
                          onPlaySelectionRange({
                            startSec: turn.startSec,
                            endSec: turnEndSec,
                            trackId: turn.trackId,
                            scope: 'track',
                          })
                        }
                        title={isFa ? 'پخش این نوبت گفتار' : 'Play this speaker turn'}
                        aria-label={isFa ? 'پخش نوبت گفتار' : 'Play speaker turn'}
                        className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] sm:min-w-[26px] sm:min-h-[26px] sm:w-[26px] sm:h-[26px] rounded border border-[var(--avp-border-subtle)] bg-[var(--avp-surface)] text-[var(--avp-text-muted)] opacity-75 hover:opacity-100 focus-visible:opacity-100 hover:text-[var(--avp-accent-text)] hover:border-[var(--avp-accent)]/50 transition-all cursor-pointer shrink-0"
                      >
                        <Play className="w-3 h-3 fill-current" strokeWidth={2} aria-hidden="true" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        onSeekSec(turn.startSec);
                        setSelectedTokenIds(turnTokenIds);
                        syncSelectionToTimeline(turnTokenIds, turn.trackId);
                      }}
                      aria-label={
                        isFa
                          ? `انتخاب کل نوبت ${turn.speakerLabel} (${turn.items.length} واژه، ${turnDurSec.toFixed(1)} ثانیه)`
                          : `Select entire turn by ${turn.speakerLabel} (${turn.items.length} words, ${turnDurSec.toFixed(1)}s)`
                      }
                      title={
                        isFa
                          ? `انتخاب کل این نوبت (${turn.items.length} واژه · ${turnDurSec.toFixed(1)} ثانیه)`
                          : `Select entire turn (${turn.items.length} words · ${turnDurSec.toFixed(1)}s)`
                      }
                      className={`inline-flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[26px] px-2 rounded border text-[11px] font-mono tabular-nums transition-all cursor-pointer shrink-0 whitespace-nowrap ${
                        isEntireTurnSelected
                          ? 'border-[var(--avp-accent)] bg-[var(--avp-accent-soft)] text-[var(--avp-accent-text)] font-semibold'
                          : 'border-[var(--avp-border-subtle)] bg-[var(--avp-surface-secondary)]/55 text-[var(--avp-text-secondary)] group-hover/turn:border-[var(--avp-border)] hover:bg-[var(--avp-surface-hover)]'
                      }`}
                    >
                      <bdi dir="ltr">{formatNumberForLocale(turnDurSec, { persianDigits, maximumFractionDigits: 1 })}s</bdi>
                      <span aria-hidden="true">·</span>
                      <span>
                        {formatNumberForLocale(turn.items.length, { persianDigits })} {isFa ? 'واژه' : 'w'}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
