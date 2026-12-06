import type { StudioWorkspaceTab } from '../utils/studioRouter';

export const DESKTOP_EXPANDED_RAIL_MIN_WIDTH = 1280;
export const MOBILE_VIEWPORT_MAX_WIDTH = 767;
export const TABLET_VIEWPORT_MAX_WIDTH = 1023;

export type ViewportTier = 'mobile' | 'tablet' | 'desktop';

/**
 * Classifies horizontal viewport width into canonical responsive layout tiers:
 * - mobile (< 768px): single-pane switched workbench with >=44px touch targets
 * - tablet (768px..1023px): 2-pane workbench (dominant center + compact right/side utility rail)
 * - desktop (>= 1024px): full 3-pane workbench
 */
export function resolveViewportTier(viewportWidth: number): ViewportTier {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return 'desktop';
  }
  if (viewportWidth <= MOBILE_VIEWPORT_MAX_WIDTH) {
    return 'mobile';
  }
  if (viewportWidth <= TABLET_VIEWPORT_MAX_WIDTH) {
    return 'tablet';
  }
  return 'desktop';
}

/**
 * Gates the [Local | Cloud] execution toggle in HeaderNav strictly on real cloud provider availability
 * so unconfigured deployments never tease a non-functional Cloud mode (AUD-09).
 */
export function shouldRenderCloudModeToggle(cloudAsrConfigured: boolean): boolean {
  return Boolean(cloudAsrConfigured);
}

/**
 * On tablet viewports (1024px–1279px), auto-collapse the left rail to its 48px
 * icon strip so the center WaveformCanvas & TranscriptPanel retain ample editing width
 * while keeping `audition-side-dock` visible.
 */
export function shouldCollapseLeftRailByDefault(viewportWidth: number): boolean {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return false;
  }
  return viewportWidth < DESKTOP_EXPANDED_RAIL_MIN_WIDTH;
}

/**
 * Returns true only when rendering the interactive Studio Audio Workbench
 * (and hides studio transport / workflow stepper when viewing dedicated Lab routes).
 */
export function shouldShowStudioWorkbenchChrome(
  isLabMode: boolean,
  activeTab: StudioWorkspaceTab,
): boolean {
  return !isLabMode || activeTab === 'studio';
}

/**
 * Computes responsive width classes for the collapsible left studio dock
 * so 1024px tablet frames preserve generous horizontal space for the center pane.
 */
export function resolveLeftRailWidthClass(
  collapsed: boolean,
  sideDockTab: 'files' | 'effects' | 'history' | 'markers',
): string {
  if (collapsed) return 'lg:w-[48px]';
  return sideDockTab === 'effects'
    ? 'lg:w-[264px] xl:w-[312px]'
    : 'lg:w-[232px] xl:w-[248px]';
}

export const INLINE_SEARCH_MIN_VIEWPORT_WIDTH = 1536;
export const COMPACT_MOBILE_WAVEFORM_MAX_WIDTH = 639;

export function shouldShowInlineTranscriptSearch(viewportWidth: number): boolean {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) return false;
  return viewportWidth >= INLINE_SEARCH_MIN_VIEWPORT_WIDTH;
}

export function shouldUseCompactMobileWaveform(
  viewportWidth: number,
  userExpandedMobile: boolean,
): boolean {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) return false;
  return viewportWidth <= COMPACT_MOBILE_WAVEFORM_MAX_WIDTH && !userExpandedMobile;
}

export interface SelectionBarResolutionInput {
  selectedWordCount: number;
  wordSpan: { startSec: number; endSec: number; durationSec: number } | null;
  wordTrackId: string | null;
  waveformSelection: {
    startSec: number;
    endSec: number;
    trackId: string;
    scope: 'track' | 'all';
  } | null;
}

export interface SelectionBarModel {
  active: boolean;
  kind: 'words' | 'range' | null;
  startSec: number;
  endSec: number;
  durationSec: number;
  trackId: string;
  scope: 'track' | 'all';
  wordCount: number;
  canEditSingleWord: boolean;
}

/**
 * Consolidates word selection + waveform selection into one canonical state for UnifiedSelectionActionBar (AUD-05).
 */
export function resolveUnifiedSelectionBarModel(
  input: SelectionBarResolutionInput,
): SelectionBarModel {
  if (input.selectedWordCount > 0 && input.wordSpan) {
    const durationSec = Math.max(
      0,
      Number((input.wordSpan.endSec - input.wordSpan.startSec).toFixed(2)),
    );
    return {
      active: true,
      kind: 'words',
      startSec: input.wordSpan.startSec,
      endSec: input.wordSpan.endSec,
      durationSec,
      trackId: input.wordTrackId ?? input.waveformSelection?.trackId ?? 'track-host',
      scope: 'all',
      wordCount: input.selectedWordCount,
      canEditSingleWord: input.selectedWordCount === 1,
    };
  }

  if (
    input.waveformSelection &&
    input.waveformSelection.endSec > input.waveformSelection.startSec
  ) {
    const durationSec = Math.max(
      0,
      Number((input.waveformSelection.endSec - input.waveformSelection.startSec).toFixed(2)),
    );
    return {
      active: true,
      kind: 'range',
      startSec: input.waveformSelection.startSec,
      endSec: input.waveformSelection.endSec,
      durationSec,
      trackId: input.waveformSelection.trackId,
      scope: input.waveformSelection.scope,
      wordCount: 0,
      canEditSingleWord: false,
    };
  }

  return {
    active: false,
    kind: null,
    startSec: 0,
    endSec: 0,
    durationSec: 0,
    trackId: 'track-host',
    scope: 'all',
    wordCount: 0,
    canEditSingleWord: false,
  };
}

export function computeSelectionZoom(
  totalDurationSec: number,
  startSec: number,
  endSec: number,
): { nextZoom: number; desiredStartSec: number } {
  const safeTotal = Math.max(0.5, totalDurationSec || 1);
  const len = Math.max(0.25, endSec - startSec);
  const nextZoom = Math.max(1, Math.min(12, Number((safeTotal / (len * 1.4)).toFixed(2))));
  const nextVisible = safeTotal / nextZoom;
  const maxStart = Math.max(0, safeTotal - nextVisible);
  const desiredStartSec = Math.max(0, Math.min(maxStart, startSec - len * 0.2));
  return { nextZoom, desiredStartSec };
}

/**
 * Computes next tab index for WAI-ARIA roving tablist keyboard navigation,
 * honoring RTL horizontal arrow direction.
 */
export function getNextRovingTabIndex(
  currentIndex: number,
  totalCount: number,
  key: string,
  isRtl: boolean,
  orientation: 'horizontal' | 'vertical' = 'horizontal',
): number | null {
  if (totalCount <= 0 || currentIndex < 0 || currentIndex >= totalCount) {
    return null;
  }

  if (key === 'Home') return 0;
  if (key === 'End') return totalCount - 1;

  const forwardKey =
    orientation === 'vertical' ? 'ArrowDown' : isRtl ? 'ArrowLeft' : 'ArrowRight';
  const backwardKey =
    orientation === 'vertical' ? 'ArrowUp' : isRtl ? 'ArrowRight' : 'ArrowLeft';

  if (key === forwardKey) {
    return (currentIndex + 1) % totalCount;
  }
  if (key === backwardKey) {
    return (currentIndex - 1 + totalCount) % totalCount;
  }
  return null;
}
