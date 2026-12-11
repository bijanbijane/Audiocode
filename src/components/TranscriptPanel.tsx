import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FileDiff,
  FileText,
  Languages,
  ListTree,
  Loader2,
  Mic,
  Pause,
  Play,
  Search,
  Sliders,
  Sparkles,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import {
  INLINE_SEARCH_MIN_VIEWPORT_WIDTH,
} from '../studio/layoutUtils';
import {
  PersianWordToken,
  RecommendationActionMode,
  Track,
} from '../contracts/v1_2';
import { flicksToSeconds, secondsToFlicks } from '../engine/timebase';
import {
  compareReferenceScriptWithTranscript,
  ProsodyAndChaptersReport,
  searchTranscriptPhonetically,
} from '../engine/persianAsrTranscriber';
import { EnglishScriptRenderMode } from '../ai-engine/asr/MultilingualCodeSwitchAndArabicEngine';
import { AudioRedactionMaskMode } from '../../packages/audio-runtime';
import type { CompanionHealthResponse } from '../host-bridge/companion/CompanionWebClient';
import type { ShahabLocalRuntimeStatusResponse } from '../asr-core/ShahabLocalHttpClient';
import type { ShahabBrowserPrepSnapshot } from '../lifecycle/ShahabBrowserModelBootstrap';
import { isShahabBrowserPrepRunnable } from '../lifecycle/ShahabBrowserModelBootstrap';
import { ShahabBrowserPrepStatusStrip } from './ShahabBrowserPrepStatusStrip';
import {
  computeInterWordGap,
  findTokensInTimeRange,
  resolvePlayheadTranscriptSync,
  resolveSelectionAudioRange,
  selectContiguousTokenRange,
  shouldBreakTranscriptParagraph,
  reconcileSelectedTokenIds,
  findTrackAwareTokensInTimeRange,
  type InterWordGap,
} from '../utils/transcriptSync';
import { isGenuineAcousticWordToken } from '../utils/exportProjection';
import {
  IndexedTranscriptSearch,
  createSearchDebouncer,
} from '../utils/indexedTranscriptSearch';
import type { WaveformSelectionState } from './AuditionTransportBar';
import { detectContentDirection, detectContentLang } from '../utils/bidi';
import { formatNumberForLocale, formatStudioTimecode } from '../utils/formatters';
import type { AlignmentResult } from '../hamta/HamtaAlignmentEngine';
import type { HamtaWorkflowState } from '../workflow/StudioWorkflowController';
import { AlignmentDiagnosticsPanel } from './shahab/AlignmentDiagnosticsPanel';
import { AccessibleModal } from './AccessibleModal';
import {
  isStudioNextStepCtaVisible,
  labelsForStudioNextStepPhase,
  type StudioNextStepPhase,
} from '../studio/studioNextStepProgression';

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
  /** Independent VAD/acoustic pauses from HAMTA (not punctuation gaps). */
  acousticPauseMarkers?: readonly {
    readonly id: string;
    readonly startSec: number;
    readonly endSec: number;
    readonly durationMs: number;
    readonly kind: string;
    readonly trackId: string;
  }[];
  /** Live session-honest HAMTA granularity message (does not claim production word accuracy). */
  hamtaSessionHonestyNotice?: string | null;
  controlledSelectedTokenIds?: string[];
  onSelectedTokenIdsChange?: (ids: string[]) => void;
  onRequestEditSingleWord?: (tokenId: string) => void;
  isTranscribingAsr?: boolean;
  /** True while primary CTA Hamta alignment is running. */
  isAligningHamta?: boolean;
  /** True while primary CTA Smart Edit / EDL analysis is running. */
  isAnalyzingSmartEdit?: boolean;
  /** Primary «مرحله بعدی» progression phase (SHAHAB → HAMTA → Smart Edit → confirm). */
  studioNextStepPhase?: StudioNextStepPhase;
  executionMode?: 'LOCAL' | 'CLOUD';
  cloudAsrConfigured?: boolean;
  companionHealth?: CompanionHealthResponse | null;
  isCheckingCompanion?: boolean;
  hasBrowserInstalledModel?: boolean;
  shahabRuntimeStatus?: ShahabLocalRuntimeStatusResponse | null;
  isInstallingBrowserModel?: boolean;
  /** Shell-load SHAHAB OPFS auto-prep snapshot (browser-first primary path). */
  shahabBrowserPrep?: ShahabBrowserPrepSnapshot | null;
  onRetryShahabBrowserPrep?: () => void;
  projectSessionNonce?: number;
  asrInlineFeedback?: AsrInlineFeedbackState | null;
  onDismissAsrInlineFeedback?: () => void;
  onRetryCompanionConnection?: () => void;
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
  onSplitToken?: (tokenId: string, splitParts?: readonly [string, string]) => void;
  onMergeSelectedTokens?: (tokenIds: readonly string[], useZwnjJoin?: boolean) => void;
  onInsertTokenAfter?: (afterTokenId: string | null, text: string) => void;
  /** @deprecated Prefer onPrimaryNextStep — kept for Advanced / legacy wiring. */
  onRunPersianAsr: () => void;
  /** Dispatches the current studio next-step phase (ASR / Hamta / Smart Edit). */
  onPrimaryNextStep?: () => void;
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
  hamtaAlignmentResult?: AlignmentResult | null;
  hamtaWorkflowState?: HamtaWorkflowState | null;
  onCancelHamtaAlignment?: () => void;
  onRetryHamtaAlignment?: () => void;
  hamtaCtcEvidenceLabel?: string | null;
  onLoadExternalCtcOnnx?: (onnxFile: File, tokensFile: File) => Promise<void> | void;
  onLoadExternalCtcJson?: (jsonFile: File) => Promise<void> | void;
  onClearExternalCtc?: () => void;
  onOpenLinguisticsInspector?: () => void;
  onOpenExportModal?: () => void;
  focusPulseNonce?: number;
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
  isFa: boolean;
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
    isFa,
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
    const endSec = flicksToSeconds(tok.range?.endFlicks ?? 0);
    const durationSec = Math.max(0, endSec - startSec);
    const hasAlignmentError =
      tok.alignmentStatus === 'ALIGNMENT_FAILED' ||
      tok.alignmentStatus === 'TRANSCRIPT_MISMATCH_SUSPECTED' ||
      tok.alignmentStatus === 'OUT_OF_AUDIO_RANGE';
    const isSegmentAnchoredOnly =
      tok.alignmentSource === 'SegmentAnchored' &&
      tok.alignmentGranularity === 'SEGMENT_LEVEL';
    const isEstimatedTiming =
      !hasAlignmentError &&
      !isSegmentAnchoredOnly &&
      (tok.alignmentSource === 'Estimated' ||
        tok.alignmentSource === 'ESTIMATED_WORD' ||
        tok.alignmentPrecision === 'distributed_segment') &&
      tok.alignmentGranularity !== 'TIMING_UNAVAILABLE' &&
      tok.alignmentPrecision !== 'missing' &&
      tok.alignmentProvenance !== 'USER_EDITED_NEEDS_REALIGNMENT';
    const isTimingValid =
      !hasAlignmentError &&
      tok.timingValid !== false &&
      tok.alignmentSource !== 'Estimated' &&
      tok.alignmentSource !== 'ESTIMATED_WORD' &&
      tok.alignmentSource !== 'SEGMENT' &&
      tok.alignmentSource !== 'TIMING_UNAVAILABLE' &&
      tok.alignmentSource !== 'AcousticSnap' &&
      tok.alignmentSource !== 'SegmentAnchored' &&
      tok.alignmentGranularity !== 'TIMING_UNAVAILABLE' &&
      tok.alignmentGranularity !== 'SEGMENT_LEVEL' &&
      tok.alignmentPrecision !== 'missing' &&
      tok.alignmentPrecision !== 'segment_anchored' &&
      tok.alignmentPrecision !== 'distributed_segment';
    const timingStatus: 'aligned' | 'segment-only' | 'estimated' | 'error' | 'unaligned' =
      hasAlignmentError
        ? 'error'
        : isTimingValid
          ? 'aligned'
          : isSegmentAnchoredOnly
            ? 'segment-only'
            : isEstimatedTiming
              ? 'estimated'
              : 'unaligned';
    const hasConfidence =
      isTimingValid &&
      tok.confidenceAvailable !== false &&
      Number.isFinite(tok.confidence) &&
      tok.confidence > 0;
    const clampedPct = Math.max(4, Math.min(100, activeProgressPct));
    const rangeTitle =
      isTimingValid && endSec > startSec
        ? isFa
          ? ` · ${startSec.toFixed(2)}s–${endSec.toFixed(2)}s (Δ ${durationSec.toFixed(2)}s)`
          : ` · ${startSec.toFixed(2)}s–${endSec.toFixed(2)}s (Δ ${durationSec.toFixed(2)}s)`
        : ` · ${startSec.toFixed(2)}s`;
    const durationClassTitle =
      tok.acousticDurationClass === 'ELONGATED' || tok.isStretchedVowel
        ? isFa
          ? ' · کشیده (آکوستیک)'
          : ' · elongated (acoustic)'
        : tok.acousticDurationClass === 'RAPID'
          ? isFa
            ? ' · سریع/کوتاه (آکوستیک)'
            : ' · rapid (acoustic)'
          : tok.acousticDurationClass === 'SHORTENED'
            ? isFa
              ? ' · کوتاه‌شده (آکوستیک)'
              : ' · shortened (acoustic)'
            : '';
    const timingTitleSuffix = hasConfidence
      ? ` · ${(tok.confidence * 100).toFixed(0)}%${tok.alignmentProvenance ? ` (${tok.alignmentProvenance})` : ''}`
      : hasAlignmentError
        ? isFa
          ? ` · خطا در هم‌ترازی (${tok.alignmentStatus})`
          : ` · Alignment error (${tok.alignmentStatus})`
        : isSegmentAnchoredOnly
          ? isFa
            ? ' · نشانگر قطعه گفتار (بدون زمان‌بندی واجی واژه)'
            : ' · Segment navigation only (no word timing)'
          : isEstimatedTiming
            ? isFa
              ? ' · زمان‌بندی تخمینی (بدون شواهد واژگانی)'
              : ' · Estimated timing (unverified)'
            : tok.alignmentProvenance === 'USER_EDITED_NEEDS_REALIGNMENT'
              ? isFa
                ? ' · ویرایش‌شده توسط کاربر (نیازمند هم‌ترازی مجدد)'
                : ' · User edited (re-alignment needed)'
              : !isTimingValid
                ? isFa
                  ? ' · زمان‌بندی دقیق ناموجود'
                  : ' · Word timing unavailable'
                : isFa
                  ? ' · اطمینان ناموجود'
                  : ' · confidence unavailable';
    const isElongatedCue = Boolean(tok.isStretchedVowel || tok.acousticDurationClass === 'ELONGATED');

    return (
      <button
        type="button"
        data-testid={`transcript-token-${tok.id}`}
        data-timing-status={timingStatus}
        data-duration-class={tok.acousticDurationClass ?? (tok.isStretchedVowel ? 'ELONGATED' : undefined)}
        data-active-playhead={isActivePlayhead ? 'true' : undefined}
        data-spoken-past={isSpokenPast && !isActivePlayhead ? 'true' : undefined}
        aria-pressed={isSelected}
        onClick={(e) => onWordClick(tok, index, e)}
        onDoubleClick={() => onWordDoubleClick(tok, index)}
        onKeyDown={(e) => onWordKeyDown(tok, index, e)}
        title={`${tok.speakerName || (isFa ? 'گوینده' : 'Speaker')}${rangeTitle}${durationClassTitle}${timingTitleSuffix}`}
        className={`group relative inline-flex items-center sm:items-baseline gap-1 px-2 sm:px-1.5 min-h-[44px] sm:min-h-0 pt-0.5 pb-1 rounded-md leading-snug transition-colors cursor-pointer ${
          isDeleted
            ? 'text-[var(--avp-danger)] line-through decoration-2 decoration-[var(--avp-danger)] bg-[var(--avp-danger-soft)]/60'
            : isSelected
            ? 'bg-[var(--avp-brand-solid)] text-[var(--avp-on-brand)] font-semibold'
            : isCurrentSearchMatch
              ? 'bg-[var(--avp-warning)] text-[var(--avp-text)] font-semibold ring-2 ring-[var(--avp-warning)]'
              : isSearchHit
                ? 'bg-[var(--avp-warning-soft)] text-[var(--avp-text)] ring-1 ring-[var(--avp-warning)] font-medium'
                : isActivePlayhead
                  ? 'bg-[var(--avp-brand)]/20 text-[var(--avp-text)] font-bold ring-[1.5px] ring-[var(--avp-brand)] shadow-xs'
                  : isInTimelineSelection
                    ? 'bg-[var(--avp-warning-soft)]/70 text-[var(--avp-text)] border-b-2 border-[var(--avp-warning)]'
                    : tok.isCrosstalkSuppressed
                      ? 'text-[var(--avp-text-faint)] line-through'
                      : tok.isDisfluency
                        ? 'bg-[var(--avp-danger-soft)] text-[var(--avp-danger)] ring-1 ring-inset ring-[var(--avp-danger)]/25 hover:opacity-90'
                        : hasAlignmentError
                          ? 'text-[var(--avp-danger)] underline decoration-wavy decoration-[var(--avp-danger)]/80 underline-offset-4 hover:bg-[var(--avp-danger-soft)]/40'
                          : tok.alignmentProvenance === 'USER_EDITED_NEEDS_REALIGNMENT'
                            ? `${isSpokenPast ? 'text-[var(--avp-text-secondary)]' : 'text-[var(--avp-text)]'} underline decoration-dotted decoration-[var(--avp-warning)] underline-offset-4 hover:bg-[var(--avp-surface-hover)]`
                            : tok.hasTrailingEzafeRisk
                              ? `${isSpokenPast ? 'text-[var(--avp-text-secondary)]' : 'text-[var(--avp-text)]'} underline decoration-dotted decoration-[var(--avp-warning)] underline-offset-4 hover:bg-[var(--avp-surface-hover)]`
                              : isElongatedCue && isTimingValid
                                ? `${isSpokenPast ? 'text-[var(--avp-text-secondary)]' : 'text-[var(--avp-text)]'} font-medium underline decoration-double decoration-[var(--avp-brand)]/70 underline-offset-4 hover:bg-[var(--avp-surface-hover)]`
                              : !isTimingValid
                                ? `${isSpokenPast ? 'text-[var(--avp-text-secondary)]/80' : 'text-[var(--avp-text)]'} underline decoration-dashed decoration-[var(--avp-border)] underline-offset-4 hover:bg-[var(--avp-surface-hover)]`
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
            aria-label={isFa ? 'خطر کسره اضافه معلق' : 'Trailing ezafe risk'}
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
        className={`relative inline-flex items-center sm:items-baseline gap-1 self-baseline rounded-md leading-snug transition-colors cursor-pointer select-none min-h-[44px] sm:min-h-0 px-2 sm:px-1.5 py-0.5 text-[11px] ${
          isActivePause
            ? 'bg-[var(--avp-warning-soft)] text-[var(--avp-warning-text)] font-semibold ring-[1.5px] ring-[var(--avp-warning)] shadow-xs'
            : isSelectedGap
              ? 'bg-[var(--avp-accent-soft)] text-[var(--avp-accent-text)] font-semibold ring-[1.5px] ring-[var(--avp-accent)]'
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
          <span aria-hidden="true" className="text-[11px] tracking-tighter opacity-70">
            ··
          </span>
        )}
        {(isSilence || isPause) && (
          <span className="font-medium">
            {isSilence ? (isFa ? 'سکوت' : 'Silence') : isFa ? 'مکث' : 'Pause'}
          </span>
        )}
        <bdi dir="ltr" className="avp-bidi-num text-[11px]">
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
  acousticPauseMarkers = [],
  hamtaSessionHonestyNotice = null,
  controlledSelectedTokenIds,
  onSelectedTokenIdsChange,
  onRequestEditSingleWord,
  isTranscribingAsr = false,
  isAligningHamta = false,
  isAnalyzingSmartEdit = false,
  studioNextStepPhase = 'SHAHAB_ASR',
  executionMode = 'LOCAL',
  cloudAsrConfigured = false,
  companionHealth = null,
  isCheckingCompanion = false,
  hasBrowserInstalledModel = false,
  shahabRuntimeStatus = null,
  isInstallingBrowserModel = false,
  shahabBrowserPrep = null,
  onRetryShahabBrowserPrep,
  projectSessionNonce = 0,
  asrInlineFeedback = null,
  onDismissAsrInlineFeedback,
  onRetryCompanionConnection,
  onLoadAndTranscribeSamplePersianAudio,
  onRunCloudGeminiAsr,
  onRunAcousticSegmentation,
  onOpenLocalModelInstaller,
  onSwitchToLocalExecutionMode,
  onSeekSec,
  onRunPersianAsr,
  onPrimaryNextStep,
  onRunForcedAlignment,
  prosodyAndChaptersReport,
  onApplyCustomLexicon,
  hamtaAlignmentResult = null,
  hamtaWorkflowState = null,
  onCancelHamtaAlignment,
  onRetryHamtaAlignment,
  hamtaCtcEvidenceLabel = null,
  onLoadExternalCtcOnnx,
  onLoadExternalCtcJson,
  onClearExternalCtc,
  onOpenLinguisticsInspector,
  onOpenExportModal,
  focusPulseNonce = 0,
}) => {
  const [pendingCtcOnnxFile, setPendingCtcOnnxFile] = useState<File | null>(null);
  const [pendingCtcTokensFile, setPendingCtcTokensFile] = useState<File | null>(null);
  const isFa = locale === 'fa';
  const [layer, setLayer] = useState<TranscriptLayer>('display');
  const [internalSelectedTokenIds, setInternalSelectedTokenIds] = useState<string[]>([]);
  const selectedTokenIds =
    controlledSelectedTokenIds !== undefined ? controlledSelectedTokenIds : internalSelectedTokenIds;
  const setSelectedTokenIds = useCallback(
    (next: string[]) => {
      if (controlledSelectedTokenIds === undefined) {
        setInternalSelectedTokenIds(next);
      }
      onSelectedTokenIdsChange?.(next);
    },
    [controlledSelectedTokenIds, onSelectedTokenIdsChange],
  );
  const [anchorTokenIndex, setAnchorTokenIndex] = useState<number | null>(null);
  const [anchorTokenId, setAnchorTokenId] = useState<string | null>(null);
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
  /** Debounced query used for costly search (AC-05-011). */
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState<string>('');
  const searchDebouncerRef = useRef(createSearchDebouncer(120));
  const transcriptSearchIndexRef = useRef(new IndexedTranscriptSearch([]));
  const [showMobileSearch, setShowMobileSearch] = useState<boolean>(false);
  const [activeMatchIdx, setActiveMatchIdx] = useState<number>(0);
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
  const [focusPulseActive, setFocusPulseActive] = useState<boolean>(false);
  const [confirmSoftDeleteTokenIds, setConfirmSoftDeleteTokenIds] = useState<readonly string[] | null>(
    null,
  );

  const hasLocalAsrReady = Boolean(
    shahabRuntimeStatus?.available ||
      companionHealth?.runtime?.available ||
      hasBrowserInstalledModel ||
      (shahabBrowserPrep && isShahabBrowserPrepRunnable(shahabBrowserPrep.state)),
  );
  const browserPrepBusy =
    isInstallingBrowserModel ||
    shahabBrowserPrep?.state === 'CHECKING' ||
    shahabBrowserPrep?.state === 'DOWNLOADING' ||
    shahabBrowserPrep?.state === 'VERIFYING';
  const nextStepLabels = labelsForStudioNextStepPhase(studioNextStepPhase);
  const showPrimaryNextStepCta = isStudioNextStepCtaVisible(studioNextStepPhase);
  const primaryNextStepBusy =
    isTranscribingAsr ||
    isAligningHamta ||
    isAnalyzingSmartEdit ||
    (studioNextStepPhase === 'SHAHAB_ASR' && browserPrepBusy && !hasLocalAsrReady);
  const primaryNextStepDisabled = primaryNextStepBusy;
  const handlePrimaryNextStepClick = onPrimaryNextStep ?? onRunPersianAsr;
  const primaryBusyLabelFa = isAligningHamta
    ? 'در حال هم‌ترازی همتا...'
    : isAnalyzingSmartEdit
      ? 'در حال تحلیل تدوین هوشمند...'
      : isTranscribingAsr
        ? 'در حال رونویسی...'
        : browserPrepBusy && !hasLocalAsrReady
          ? 'آماده‌سازی...'
          : nextStepLabels.buttonFa;
  const primaryBusyLabelEn = isAligningHamta
    ? 'Aligning with HAMTA...'
    : isAnalyzingSmartEdit
      ? 'Analyzing Smart Edit...'
      : isTranscribingAsr
        ? 'Transcribing...'
        : browserPrepBusy && !hasLocalAsrReady
          ? 'Preparing...'
          : nextStepLabels.buttonEn;

  useEffect(() => {
    if (!focusPulseNonce) return;
    const container = streamContainerRef.current;
    if (container) {
      container.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      container.focus({ preventScroll: true });
    }
    setFocusPulseActive(true);
    const timer = window.setTimeout(() => setFocusPulseActive(false), 1200);
    return () => window.clearTimeout(timer);
  }, [focusPulseNonce]);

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

  // AC-05-011: rebuild inverted index when token corpus changes.
  useEffect(() => {
    transcriptSearchIndexRef.current.rebuild(tokens);
  }, [tokens]);

  // AC-05-011: debounce search input before expensive work.
  useEffect(() => {
    const debouncer = searchDebouncerRef.current;
    debouncer.schedule(phoneticQuery, setDebouncedSearchQuery);
    return () => debouncer.cancel();
  }, [phoneticQuery]);

  // Combined Persian/Arabic/ZWNJ (indexed) + phonetic (windowed when large)
  const normalizedSearchResult = useMemo(
    () => transcriptSearchIndexRef.current.search(debouncedSearchQuery),
    [tokens, debouncedSearchQuery],
  );

  const phoneticHits = useMemo(() => {
    if (!debouncedSearchQuery.trim()) return [];
    // Cost ceiling: full phonetic only for moderate corpora; else search visible window.
    const corpus =
      tokens.length <= 5_000
        ? tokens
        : tokens.slice(visibleSliceStart, visibleSliceStart + HIGH_SCALE_PAGE_SIZE);
    return searchTranscriptPhonetically(corpus, debouncedSearchQuery);
  }, [tokens, debouncedSearchQuery, visibleSliceStart]);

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
  }, [debouncedSearchQuery]);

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

  const scriptDiffReport = useMemo(() => {
    if (!showScriptDiffDrawer) return null;
    const primaryTrackId = tracks[0]?.id ?? 'track-host';
    return compareReferenceScriptWithTranscript({
      referenceScript: referenceBookScript,
      tokens,
      targetTrackId: primaryTrackId,
    });
  }, [showScriptDiffDrawer, referenceBookScript, tokens, tracks]);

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
      onSyncTimelineSelection?.({
        startSec: gap.startSec,
        endSec: gap.endSec,
        trackId: gap.trackId,
        scope: 'all',
      });
    },
    [onSeekSec, onSyncTimelineSelection, setSelectedTokenIds],
  );

  const playTokenIntervalIfTimed = useCallback(
    (tokenIds: readonly string[], trackId: string) => {
      if (!onPlaySelectionRange || tokenIds.length === 0) return;
      const timedIds = tokenIds.filter((id) => {
        const token = tokens.find((candidate) => candidate.id === id);
        return token ? isGenuineAcousticWordToken(token) : false;
      });
      if (timedIds.length === 0) return;
      const span = resolveSelectionAudioRange(tokens, timedIds, totalDurationSec);
      if (!span || span.endSec - span.startSec < 0.05) return;
      onPlaySelectionRange({
        startSec: span.startSec,
        endSec: span.endSec,
        trackId,
        scope: 'all',
      });
    },
    [onPlaySelectionRange, tokens, totalDurationSec],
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
        playTokenIntervalIfTimed(rangeIds, tok.trackId);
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
        playTokenIntervalIfTimed(next, tok.trackId);
        return;
      }

      // Plain click selects the single clicked word (or deselects if it was the sole selection)
      const isSoleSelected =
        activeSelectedIds.length === 1 && activeSelectedIds[0] === tok.id;
      const next = isSoleSelected ? [] : [tok.id];
      setSelectedTokenIds(next);
      syncSelectionToTimeline(next, tok.trackId);
      if (next.length > 0) {
        playTokenIntervalIfTimed(next, tok.trackId);
      }
    },
    [
      activeSelectedIds,
      anchorTokenIndex,
      onSeekSec,
      playTokenIntervalIfTimed,
      syncSelectionToTimeline,
      tokens,
    ],
  );

  const handleWordDoubleClick = useCallback(
    (tok: PersianWordToken, globalIndex: number) => {
      const startSec = flicksToSeconds(tok.range?.startFlicks ?? 0);
      onSeekSec(startSec);
      setAnchorTokenIndex(globalIndex);
      setSelectedTokenIds([tok.id]);
      syncSelectionToTimeline([tok.id], tok.trackId);
      onRequestEditSingleWord?.(tok.id);
    },
    [onRequestEditSingleWord, onSeekSec, setSelectedTokenIds, syncSelectionToTimeline],
  );

  const handleWordKeyDown = useCallback(
    (tok: PersianWordToken, globalIndex: number, e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (e.nativeEvent.isComposing) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && wordInteractionMode === 'EDIT') {
        e.preventDefault();
        if (deletedWordTokenIds.includes(tok.id)) {
          onRestoreWord?.(tok.id);
        } else {
          // Engine III product contract: manual deletion requires explicit confirmation.
          const ids =
            selectedTokenIds.includes(tok.id) && selectedTokenIds.length > 0
              ? selectedTokenIds
              : [tok.id];
          setConfirmSoftDeleteTokenIds(ids);
        }
        return;
      }
      if (e.key === 'Escape') {
        setSelectedTokenIds([]);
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
    [
      anchorTokenIndex,
      deletedWordTokenIds,
      isFa,
      onRestoreWord,
      onSeekSec,
      onSyncTimelineSelection,
      selectedTokenIds,
      setSelectedTokenIds,
      syncSelectionToTimeline,
      tokens,
      wordInteractionMode,
    ],
  );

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
      {/* Responsive Editorial Toolbar (Wraps cleanly in narrow 468px tablet panes & mobile, Single-Line >=1280px) */}
      <div className="relative shrink-0">
        <div className="min-h-[40px] sm:min-h-[38px] px-2.5 sm:px-3 py-1.5 sm:py-1 border-b border-[var(--avp-border)] bg-[var(--avp-surface)] flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
          {/* Cluster 1 (Row 1 Start): Title + Word Count + Inline Desktop Search (2xl+) */}
          <div className="order-1 flex items-center gap-1.5 sm:gap-2 min-w-0 2xl:flex-1">
            <div className="flex items-center gap-1.5 shrink-0">
              <h2 className="text-[12px] sm:text-[12.5px] font-bold text-[var(--avp-text)] whitespace-nowrap">
                {isFa ? 'متن رونویسی' : 'Transcript'}
              </h2>
              <span
                data-testid="transcript-token-count"
                className="inline-flex items-center h-[22px] px-1.5 rounded bg-[var(--avp-surface-secondary)] border border-[var(--avp-border-subtle)] text-[11px] font-medium text-[var(--avp-text-secondary)] whitespace-nowrap"
              >
                <bdi dir="ltr" className="avp-bidi-num font-mono font-semibold">
                  {formatNumberForLocale(tokens.length, { persianDigits })}
                </bdi>
                <span className="hidden 2xl:inline ms-1">{isFa ? 'واژه' : 'words'}</span>
              </span>
            </div>

            <span className="avp-divider-v hidden 2xl:inline-block" aria-hidden="true" />

            {/* Wide Desktop Inline Search Input (2xl+ >= 1536px to prevent 1280/1440px toolbar overlap) */}
            <div
              data-inline-search-min-width={INLINE_SEARCH_MIN_VIEWPORT_WIDTH}
              className="hidden 2xl:flex items-center gap-1 flex-1 min-w-[140px] max-w-[220px]"
            >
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
          </div>

          {/* Cluster 2: Word interaction mode only (AUDIT-006 — Layers moved to advanced tools) */}
          <div className="order-3 sm:order-2 flex items-center gap-1.5 min-w-0 w-full sm:w-auto">
            <div
              role="group"
              aria-label={isFa ? 'حالت تعامل واژه' : 'Word interaction mode'}
              className="avp-segmented avp-segmented-sm flex-1 sm:flex-initial min-w-[110px] p-[2px]"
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
                  className="avp-segmented-item flex-1 sm:flex-initial min-h-[40px] sm:min-h-[24px] px-2"
                >
                  {mode === 'NAVIGATION'
                    ? (isFa ? 'ناوبری' : 'Navigation')
                    : (isFa ? 'ویرایش' : 'Edit')}
                </button>
              ))}
            </div>
          </div>

          {/* Cluster 3: Search (<2xl), Text Tools, Setup & ASR (AUDIT-006 — Pauses in advanced) */}
          <div className="order-2 sm:order-3 flex items-center justify-end gap-1 sm:gap-1.5 min-w-0 shrink-0">
            <div className="2xl:hidden shrink-0">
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
              <span className="hidden 2xl:inline">{isFa ? 'ابزارهای متنی' : 'Text Tools'}</span>
              {showAdvancedTools ? (
                <ChevronUp className="w-3 h-3 hidden sm:inline" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3 h-3 hidden sm:inline" strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>

            {showPrimaryNextStepCta ? (
              <button
                type="button"
                data-testid="btn-run-persian-asr"
                data-primary-cta="marhale-baadi"
                data-studio-next-phase={studioNextStepPhase}
                disabled={primaryNextStepDisabled}
                onClick={handlePrimaryNextStepClick}
                title={isFa ? nextStepLabels.titleFa : nextStepLabels.titleEn}
                aria-label={
                  primaryNextStepBusy
                    ? isFa
                      ? primaryBusyLabelFa
                      : primaryBusyLabelEn
                    : isFa
                      ? nextStepLabels.ariaFa
                      : nextStepLabels.ariaEn
                }
                className={`avp-btn avp-btn-sm min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-[26px] sm:h-[26px] shrink-0 ${
                  studioNextStepPhase === 'SHAHAB_ASR' ? 'avp-btn-primary' : 'avp-btn-tonal'
                }`}
              >
                {primaryNextStepBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : studioNextStepPhase === 'HAMTA_ALIGN' ? (
                  <Languages className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                ) : studioNextStepPhase === 'SMART_EDIT' ? (
                  <Wand2 className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Mic className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                )}
                <span className="hidden sm:inline">
                  {isFa ? primaryBusyLabelFa : primaryBusyLabelEn}
                </span>
              </button>
            ) : (
              <span
                data-testid="studio-final-confirm-hint"
                data-studio-next-phase={studioNextStepPhase}
                className="hidden sm:inline text-[11px] text-[var(--avp-text-secondary)] px-2"
              >
                {isFa ? nextStepLabels.helperFa : nextStepLabels.helperEn}
              </span>
            )}
          </div>
        </div>

        {showPrimaryNextStepCta ? (
          <p
            data-testid="shahab-primary-cta-copy"
            className="px-3 sm:px-4 pb-2 text-[11px] text-[var(--avp-text-secondary)]"
          >
            {isFa ? nextStepLabels.helperFa : nextStepLabels.helperEn}
          </p>
        ) : null}

        {/* Accessible screen-reader status */}
        <div data-testid="transcript-shahab-status" className="sr-only">
          {hasLocalAsrReady
            ? isFa
              ? 'مدل مرورگر شهاب (ONNX/WASM) آماده'
              : 'SHAHAB browser model (ONNX/WASM) ready'
            : browserPrepBusy
              ? isFa
                ? 'آماده‌سازی مدل مرورگر شهاب...'
                : 'Preparing SHAHAB browser model...'
              : isCheckingCompanion
                ? isFa
                  ? 'بررسی موتور محلی...'
                  : 'Checking local ASR...'
                : isFa
                  ? 'مدل مرورگر شهاب آماده نیست'
                  : 'SHAHAB browser model not ready'}
        </div>
      </div>

      {shahabBrowserPrep ? (
        <ShahabBrowserPrepStatusStrip
          snapshot={shahabBrowserPrep}
          locale={locale}
          onRetry={onRetryShahabBrowserPrep}
        />
      ) : null}

      {wordInteractionMode === 'EDIT' && (
        <div
          data-testid="transcript-edit-mode-hint"
          className="px-3 py-1 border-b border-[var(--avp-border-subtle)] bg-[var(--avp-surface-secondary)]/55 text-[11px] text-[var(--avp-text-secondary)] flex items-center justify-between gap-2"
        >
          <span>
            {isFa
              ? 'حالت ویرایش: املا و «علامت حذف متن» فقط روی رونویسی اثر دارند (صوت و بازهٔ مبدأ دست‌نخورده). حذف صوت فقط با برش Ripple یا Room Tone در نوار انتخاب.'
              : 'Edit mode: spelling and Mark Deleted affect transcript only (audio and source timing untouched). Remove audio only via Ripple Cut or Room Tone on the selection bar.'}
          </span>
        </div>
      )}

      {/* Collapsible Compact/Tablet/Laptop Search Row (<2xl, toggled via search icon) */}
      {showMobileSearch && (
        <div className="2xl:hidden px-3 py-1.5 border-b border-[var(--avp-border)] bg-[var(--avp-surface-secondary)] flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-3.5 h-3.5 text-[var(--avp-text-faint)] absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <input
              type="text"
              data-testid="input-phonetic-search-expanded"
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
          {phoneticQuery.trim() && (
            <div className="flex items-center gap-0.5 shrink-0">
              <span className="text-[11px] avp-bidi-num text-[var(--avp-text-secondary)] px-1">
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
                  onClick={handleSelectAllSearchHits}
                  className="avp-btn avp-btn-sm avp-btn-tonal min-h-[44px] sm:min-h-[26px]"
                >
                  {isFa ? 'انتخاب' : 'Select'}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Contextual Advanced Text Tools Popover (AUDIT-006: Layers + Pause markers live here) */}
      {showAdvancedTools && (
        <div
          data-testid="transcript-advanced-tools-popover"
          className="relative z-[calc(var(--avp-z-popover)+20)] px-4 py-2.5 border-b border-[var(--avp-border)] bg-[var(--avp-surface-floating)] shadow-[var(--avp-shadow-md)] max-h-[min(420px,45vh)] overflow-y-auto space-y-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label={isFa ? 'لایه متن' : 'Transcript layer'}
              className="avp-segmented avp-segmented-sm p-[2px]"
            >
              {layerLabels.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`btn-transcript-layer-${item.id}`}
                  onClick={() => setLayer(item.id)}
                  aria-pressed={layer === item.id}
                  className="avp-segmented-item min-h-[40px] sm:min-h-[24px] px-2"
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
              className={`inline-flex items-center justify-center gap-1 min-h-[40px] sm:min-h-[26px] px-2 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                showInterWordPauses
                  ? 'border-[var(--avp-accent)]/40 bg-[var(--avp-accent-soft)] text-[var(--avp-accent-text)] font-semibold'
                  : 'border-[var(--avp-border)] bg-[var(--avp-surface)] text-[var(--avp-text-secondary)] hover:text-[var(--avp-text)] hover:bg-[var(--avp-surface-hover)]'
              }`}
            >
              <Pause className="w-3 h-3" strokeWidth={1.85} aria-hidden="true" />
              <span>{isFa ? 'مکث‌ها' : 'Pauses'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {onOpenLocalModelInstaller && (
              <button
                type="button"
                data-testid="btn-transcript-model-setup"
                onClick={onOpenLocalModelInstaller}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-surface-hover)] text-[var(--avp-accent-text)] cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>{isFa ? 'نصب دستی مدل مرورگر' : 'Manual browser model install'}</span>
              </button>
            )}

            {onRunAcousticSegmentation && (
              <button
                type="button"
                data-testid="btn-empty-acoustic-segment"
                disabled={isTranscribingAsr}
                onClick={onRunAcousticSegmentation}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-surface-hover)] text-[var(--avp-text)] cursor-pointer disabled:opacity-50"
              >
                <Wand2 className="w-3.5 h-3.5 text-[var(--avp-accent)]" strokeWidth={1.75} />
                <span>{isFa ? 'بخش‌بندی زمانی' : 'Acoustic Segments'}</span>
              </button>
            )}

            {onLoadAndTranscribeSamplePersianAudio && (
              <button
                type="button"
                data-testid="btn-empty-test-sample-persian"
                disabled={isTranscribingAsr}
                onClick={onLoadAndTranscribeSamplePersianAudio}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-surface-hover)] text-[var(--avp-text)] cursor-pointer disabled:opacity-50"
              >
                <Mic className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>{isFa ? 'تست با نمونه فارسی' : 'Test Persian Sample'}</span>
              </button>
            )}

            <button
              type="button"
              data-testid="btn-toggle-forced-align"
              onClick={() => setShowForcedAlignDrawer((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-surface-hover)] text-[var(--avp-text)] cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[var(--avp-warning)]" />
              <span>{isFa ? 'هم‌ترازی همتا (HAMTA)' : 'HAMTA Forced Align'}</span>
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

            <button
              type="button"
              data-testid="btn-toggle-prosody-lexicon"
              onClick={() => setShowProsodyLexiconDrawer((v) => !v)}
              className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-[30px] px-2.5 py-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-surface-hover)] text-[var(--avp-text)] cursor-pointer"
            >
              <ListTree className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isFa ? 'فصل‌بندی و واژگان' : 'Chapters & Lexicon'}</span>
            </button>

            {onOpenLinguisticsInspector && (
              <button
                type="button"
                data-testid="btn-crosslink-linguistics"
                onClick={() => {
                  setShowAdvancedTools(false);
                  onOpenLinguisticsInspector();
                }}
                className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-[30px] px-2.5 py-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-surface-hover)] text-[var(--avp-accent-text)] cursor-pointer"
              >
                <Languages className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isFa ? 'پالایش زبان‌شناختی (EDL)' : 'Persian Linguistics (EDL)'}</span>
              </button>
            )}

            {onOpenExportModal && (
              <button
                type="button"
                data-testid="btn-crosslink-subtitle-export"
                onClick={() => {
                  setShowAdvancedTools(false);
                  onOpenExportModal();
                }}
                className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-[30px] px-2.5 py-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-surface-hover)] text-[var(--avp-accent-text)] cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isFa ? 'خروجی SRT / VTT / TextGrid' : 'Export SRT / VTT / TextGrid'}</span>
              </button>
            )}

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
                  {isFa
                    ? 'هم‌ترازی متن با صوت — موتور دوم همتا (HAMTA)'
                    : 'HAMTA (Engine 2) — Forced Text-to-Audio Alignment'}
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
              {(onLoadExternalCtcOnnx || onLoadExternalCtcJson) && (
                <div
                  data-testid="hamta-ctc-evidence-loader"
                  className="rounded-lg border border-[var(--avp-border-subtle)] bg-[var(--avp-bg)] p-2 space-y-1.5 text-[11px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--avp-text-secondary)]">
                      {isFa
                        ? 'شواهد آکوستیک CTC اختیاری (برای زمان‌بندی واژگانی دقیق):'
                        : 'Optional CTC Acoustic Evidence (for word-level timing):'}
                    </span>
                    <span
                      data-testid="hamta-ctc-status-label"
                      className="font-mono text-[10px] text-[var(--avp-text-muted)]"
                    >
                      {hamtaCtcEvidenceLabel
                        ? hamtaCtcEvidenceLabel
                        : isFa
                          ? 'بدون CTC (VAD قطعه‌ای / یا پس از ASR تک‌پنجره‌ای)'
                          : 'No CTC yet (segment VAD / or after single-window ASR)'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {onLoadExternalCtcOnnx && (
                      <>
                        <label className="avp-btn avp-btn-outline min-h-[28px] px-2 text-[10px] cursor-pointer">
                          <span>{pendingCtcOnnxFile ? pendingCtcOnnxFile.name : isFa ? 'فایل .onnx' : '.onnx file'}</span>
                          <input
                            type="file"
                            accept=".onnx"
                            data-testid="input-hamta-ctc-onnx"
                            className="sr-only"
                            onChange={(e) => {
                              const file = e.target.files?.[0] ?? null;
                              setPendingCtcOnnxFile(file);
                              if (file && pendingCtcTokensFile) {
                                void onLoadExternalCtcOnnx(file, pendingCtcTokensFile);
                              }
                            }}
                          />
                        </label>
                        <label className="avp-btn avp-btn-outline min-h-[28px] px-2 text-[10px] cursor-pointer">
                          <span>{pendingCtcTokensFile ? pendingCtcTokensFile.name : 'tokens.txt'}</span>
                          <input
                            type="file"
                            accept=".txt"
                            data-testid="input-hamta-ctc-tokens"
                            className="sr-only"
                            onChange={(e) => {
                              const file = e.target.files?.[0] ?? null;
                              setPendingCtcTokensFile(file);
                              if (file && pendingCtcOnnxFile) {
                                void onLoadExternalCtcOnnx(pendingCtcOnnxFile, file);
                              }
                            }}
                          />
                        </label>
                      </>
                    )}
                    {onLoadExternalCtcJson && (
                      <label className="avp-btn avp-btn-outline min-h-[28px] px-2 text-[10px] cursor-pointer">
                        <span>{isFa ? 'شواهد .ctc.json' : 'Load .ctc.json'}</span>
                        <input
                          type="file"
                          accept=".json,application/json"
                          data-testid="input-hamta-ctc-json"
                          className="sr-only"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) void onLoadExternalCtcJson(file);
                          }}
                        />
                      </label>
                    )}
                    {hamtaCtcEvidenceLabel && onClearExternalCtc && (
                      <button
                        type="button"
                        data-testid="btn-clear-hamta-ctc"
                        onClick={() => {
                          setPendingCtcOnnxFile(null);
                          setPendingCtcTokensFile(null);
                          onClearExternalCtc();
                        }}
                        className="avp-btn avp-btn-outline min-h-[28px] px-2 text-[10px] text-[var(--avp-danger)]"
                      >
                        {isFa ? 'حذف شواهد CTC' : 'Clear CTC'}
                      </button>
                    )}
                  </div>
                </div>
              )}
              <AlignmentDiagnosticsPanel
                result={hamtaAlignmentResult}
                locale={locale}
                onSeekSec={onSeekSec}
              />
              {hamtaWorkflowState?.status === 'RUNNING' && (
                <div
                  data-testid="hamta-running-progress"
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-[var(--avp-brand)]/30 bg-[var(--avp-brand-soft)]/50 text-[11px]"
                >
                  <span className="flex items-center gap-1.5 text-[var(--avp-text)]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--avp-brand)]" aria-hidden="true" />
                    <span>{hamtaWorkflowState.message}</span>
                    {typeof hamtaWorkflowState.progressPct === 'number' && (
                      <bdi dir="ltr" className="font-mono text-[10px]">
                        ({hamtaWorkflowState.progressPct}%)
                      </bdi>
                    )}
                  </span>
                  {onCancelHamtaAlignment && (
                    <button
                      type="button"
                      data-testid="btn-cancel-hamta-alignment"
                      onClick={onCancelHamtaAlignment}
                      className="avp-btn avp-btn-outline min-h-[26px] px-2 text-[10px] text-[var(--avp-danger)]"
                    >
                      {isFa ? 'لغو' : 'Cancel'}
                    </button>
                  )}
                </div>
              )}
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
                  disabled={hamtaWorkflowState?.status === 'RUNNING'}
                  data-testid="btn-apply-forced-align"
                  className="avp-btn avp-btn-primary min-h-[44px] sm:min-h-[28px] disabled:opacity-50"
                >
                  {hamtaWorkflowState?.status === 'RUNNING'
                    ? isFa
                      ? 'در حال هم‌ترازی...'
                      : 'Aligning...'
                    : isFa
                      ? 'اجرای هم‌ترازی همتا (HAMTA)'
                      : 'Run HAMTA Alignment'}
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
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--avp-brand-solid)] text-[var(--avp-on-brand)] font-semibold text-xs hover:bg-[var(--avp-brand-solid-hover)] disabled:opacity-50 cursor-pointer"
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
                  className="px-2.5 py-1.5 rounded-lg bg-[var(--avp-brand-solid)] text-[var(--avp-on-brand)] hover:bg-[var(--avp-brand-solid-hover)] font-semibold text-xs cursor-pointer"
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
                  {isFa ? 'هم‌ترازی همتا (HAMTA)' : 'HAMTA Forced Align'}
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

              {asrInlineFeedback.kind === 'NO_SPEECH' && onLoadAndTranscribeSamplePersianAudio && (
                <button
                  type="button"
                  data-testid="btn-inline-test-sample-persian"
                  disabled={isTranscribingAsr}
                  onClick={onLoadAndTranscribeSamplePersianAudio}
                  className="px-2.5 py-1.5 rounded-lg bg-[var(--avp-brand-solid)] text-[var(--avp-on-brand)] font-semibold text-xs hover:bg-[var(--avp-brand-solid-hover)] disabled:opacity-50 cursor-pointer"
                >
                  {isFa ? 'تست با نمونه صوت واقعی فارسی' : 'Test Real Persian Sample'}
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

            </div>
          )}

          {hamtaAlignmentResult && (
            <AlignmentDiagnosticsPanel
              result={hamtaAlignmentResult}
              locale={locale}
              compact
              onSeekSec={onSeekSec}
            />
          )}
        </div>
      )}

      {/* HAMTA Re-alignment Needed / Preserved Timing Compact Prompt */}
      {hamtaWorkflowState &&
        (hamtaWorkflowState.pendingRealignmentTokenIds.length > 0 ||
          hamtaWorkflowState.status === 'RUNNING') && (
          <div
            data-testid="hamta-workflow-status-bar"
            className="px-4 py-1.5 border-b border-[var(--avp-border)] bg-[var(--avp-surface-secondary)]/85 flex flex-wrap items-center justify-between gap-2 text-[11px]"
          >
            <div className="flex items-center gap-1.5 text-[var(--avp-text-secondary)]">
              {hamtaWorkflowState.status === 'RUNNING' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--avp-brand)] shrink-0" aria-hidden="true" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 text-[var(--avp-warning)] shrink-0" aria-hidden="true" />
              )}
              <span>
                {hamtaWorkflowState.status === 'RUNNING'
                  ? hamtaWorkflowState.message
                  : isFa
                    ? `${formatNumberForLocale(hamtaWorkflowState.pendingRealignmentTokenIds.length, { persianDigits })} واژه پس از ویرایش متن نیازمند هم‌ترازی مجدد با همتا است.`
                    : `${hamtaWorkflowState.pendingRealignmentTokenIds.length} edited word(s) need HAMTA re-alignment.`}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {hamtaWorkflowState.status === 'RUNNING' && onCancelHamtaAlignment ? (
                <button
                  type="button"
                  onClick={onCancelHamtaAlignment}
                  className="avp-btn avp-btn-outline min-h-[26px] px-2 text-[10px] text-[var(--avp-danger)]"
                >
                  {isFa ? 'لغو هم‌ترازی' : 'Cancel'}
                </button>
              ) : (
                onRetryHamtaAlignment && (
                  <button
                    type="button"
                    data-testid="btn-hamta-realign-pending"
                    onClick={onRetryHamtaAlignment}
                    className="avp-btn avp-btn-outline min-h-[26px] px-2 text-[10px] text-[var(--avp-accent-text)]"
                  >
                    {isFa ? 'هم‌ترازی مجدد با همتا' : 'Re-align with HAMTA'}
                  </button>
                )
              )}
            </div>
          </div>
        )}

      {hamtaSessionHonestyNotice && (
        <div
          data-testid="hamta-session-honesty-banner"
          role="status"
          className="px-4 py-2 border-b border-[var(--avp-border)] bg-[var(--avp-surface-secondary)] text-[11px] text-[var(--avp-text-secondary)] leading-relaxed"
        >
          {hamtaSessionHonestyNotice}
          {acousticPauseMarkers.length > 0 && (
            <span className="block mt-1 text-[10px] text-[var(--avp-text-faint)]">
              {isFa
                ? `${acousticPauseMarkers.length} مکث آکوستیک مستقل از تحلیل VAD روی تایملاین نشانه‌گذاری شد.`
                : `${acousticPauseMarkers.length} independent acoustic pauses marked from VAD analysis.`}
            </span>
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
        tabIndex={-1}
        data-testid="transcript-word-stream"
        className={`flex-1 px-3 sm:px-6 py-2.5 sm:py-4 min-h-[220px] overflow-y-auto bg-[var(--avp-surface)] avp-transcript-body focus:outline-none ${
          focusPulseActive ? 'ring-2 ring-inset ring-[var(--avp-accent)]/60 transition-shadow' : ''
        }`}
      >
        {tokens.length === 0 ? (
          <div className="py-10 text-center space-y-3">
            <p className="text-sm font-semibold text-[var(--avp-text)]">
              {isFa
                ? 'هنوز رونویسی برای این فایل تولید نشده است'
                : 'No transcript has been generated for this audio yet'}
            </p>
            <p className="text-xs text-[var(--avp-text-muted)] max-w-md mx-auto">
              {isFa ? nextStepLabels.helperFa : nextStepLabels.helperEn}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {showPrimaryNextStepCta ? (
                <button
                  type="button"
                  data-testid="btn-empty-next-step"
                  data-primary-cta="marhale-baadi"
                  data-studio-next-phase={studioNextStepPhase}
                  disabled={primaryNextStepDisabled}
                  onClick={handlePrimaryNextStepClick}
                  className="avp-btn avp-btn-primary min-h-[44px] sm:min-h-[32px]"
                >
                  {primaryNextStepBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Mic className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                  )}
                  <span>{isFa ? primaryBusyLabelFa : primaryBusyLabelEn}</span>
                </button>
              ) : null}

              <button
                type="button"
                data-testid="btn-empty-open-advanced"
                onClick={() => setShowAdvancedTools(true)}
                className="avp-btn avp-btn-outline min-h-[44px] sm:min-h-[32px]"
              >
                <Sliders className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>{isFa ? 'پیشرفته' : 'Advanced'}</span>
              </button>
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
                    className="col-span-2 row-start-2 sm:col-span-1 sm:col-start-2 sm:row-start-1 w-full flex flex-wrap items-baseline gap-x-1.5 gap-y-2 max-w-[74ch]"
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
                            isFa={isFa}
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

      <AccessibleModal
        isOpen={confirmSoftDeleteTokenIds !== null}
        onClose={() => setConfirmSoftDeleteTokenIds(null)}
        labelledBy="transcript-confirm-soft-delete-title"
        dir={isFa ? 'rtl' : 'ltr'}
        dataTestId="transcript-confirm-soft-delete-modal"
      >
        <div className="bg-[var(--avp-surface)] rounded-xl border border-[var(--avp-border)] shadow-xl max-w-md w-[min(92vw,28rem)] overflow-hidden">
          <div className="px-5 py-4 border-b border-[var(--avp-border)] space-y-1.5">
            <h3
              id="transcript-confirm-soft-delete-title"
              className="text-sm font-bold text-[var(--avp-text)]"
            >
              {isFa ? 'تأیید علامت حذف متن' : 'Confirm text Mark Deleted'}
            </h3>
            <p className="text-[12px] text-[var(--avp-text-secondary)] leading-relaxed">
              {isFa
                ? `${formatNumberForLocale(confirmSoftDeleteTokenIds?.length ?? 0, { persianDigits })} واژه در رونویسی علامت حذف می‌شوند. صوت بدون تغییر می‌ماند و بازگردانی ممکن است.`
                : `${confirmSoftDeleteTokenIds?.length ?? 0} word(s) will be soft-deleted in the transcript. Audio stays unchanged and can be restored.`}
            </p>
          </div>
          <div className="px-5 py-3 flex justify-end gap-2">
            <button
              type="button"
              className="avp-btn avp-btn-outline"
              onClick={() => setConfirmSoftDeleteTokenIds(null)}
            >
              {isFa ? 'انصراف' : 'Cancel'}
            </button>
            <button
              type="button"
              data-testid="btn-confirm-transcript-soft-delete"
              className="avp-btn avp-btn-primary"
              onClick={() => {
                const ids = confirmSoftDeleteTokenIds;
                setConfirmSoftDeleteTokenIds(null);
                if (ids && ids.length > 0) {
                  void onDeleteSelectedWords?.(ids);
                }
              }}
            >
              {isFa ? 'تأیید حذف متن' : 'Confirm deletion'}
            </button>
          </div>
        </div>
      </AccessibleModal>
    </section>
  );
};
