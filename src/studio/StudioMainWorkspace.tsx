import React, { useCallback, useEffect, useState } from 'react';
import { WaveformCanvas } from '../components/WaveformCanvas';
import { TranscriptPanel } from '../components/TranscriptPanel';
import { UnifiedEditorialInspector } from '../components/UnifiedEditorialInspector';
import { AuditionSideDock, type AuditionDockTabId } from '../components/AuditionSideDock';
import { DspControlRack } from '../components/DspControlRack';
import { UnifiedSelectionActionBar } from '../components/UnifiedSelectionActionBar';
import { reconcileSelectedTokenIds } from '../utils/transcriptSync';
import {
  resolveLeftRailWidthClass,
  resolveViewportTier,
  type ViewportTier,
} from './layoutUtils';
import { AccessibleStudioLiveRegion } from '../ui/accessibility/AccessibleStudioLiveRegion';
import {
  STUDIO_SPLIT_SASH_DEFAULT_PX,
  STUDIO_SPLIT_SASH_MAX_PX,
  STUDIO_SPLIT_SASH_MIN_PX,
  nextStudioSplitHeightFromKey,
  studioSplitValueText,
} from '../ui/accessibility/studioSplitSash';

export interface StudioMainWorkspaceProps {
  isFa: boolean;
  mobileStudioPane: 'center' | 'suggestions' | 'files';
  onChangeMobileStudioPane: (pane: 'center' | 'suggestions' | 'files') => void;
  showSuggestionsPanel: boolean;
  showFilesPanel: boolean;
  inspectorOnFlexStart: boolean;
  leftRailCollapsed: boolean;
  sideDockTab: AuditionDockTabId;
  onStartSplitSashDrag: (e: React.MouseEvent<HTMLDivElement>) => void;
  onResetTrackHeight: () => void;
  trackHeightPx?: number;
  onTrackHeightChange?: (px: number) => void;
  inspectorProps: React.ComponentProps<typeof UnifiedEditorialInspector>;
  waveformProps: React.ComponentProps<typeof WaveformCanvas>;
  transcriptProps: React.ComponentProps<typeof TranscriptPanel>;
  sideDockProps: Omit<React.ComponentProps<typeof AuditionSideDock>, 'dspRackNode'>;
  dspRackProps: React.ComponentProps<typeof DspControlRack>;
}

function useViewportTier(): ViewportTier {
  const [tier, setTier] = useState<ViewportTier>(() =>
    typeof window !== 'undefined' ? resolveViewportTier(window.innerWidth) : 'desktop',
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => {
      const next = resolveViewportTier(window.innerWidth);
      setTier((prev) => (prev === next ? prev : next));
    };
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  return tier;
}

export const StudioMainWorkspace: React.FC<StudioMainWorkspaceProps> = ({
  isFa,
  mobileStudioPane,
  onChangeMobileStudioPane,
  showSuggestionsPanel,
  showFilesPanel,
  inspectorOnFlexStart,
  leftRailCollapsed,
  sideDockTab,
  onStartSplitSashDrag,
  onResetTrackHeight,
  trackHeightPx = STUDIO_SPLIT_SASH_DEFAULT_PX,
  onTrackHeightChange,
  inspectorProps,
  waveformProps,
  transcriptProps,
  sideDockProps,
  dspRackProps,
}) => {
  const viewportTier = useViewportTier();
  const [selectedTokenIds, setSelectedTokenIds] = useState<string[]>([]);
  const [editingTokenId, setEditingTokenId] = useState<string | null>(null);
  const [viewFocusRange, setViewFocusRange] = useState<{
    startSec: number;
    endSec: number;
    nonce: number;
  } | null>(null);

  const handleSplitSashKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const next = nextStudioSplitHeightFromKey(trackHeightPx, e.key);
      if (next == null) return;
      e.preventDefault();
      onTrackHeightChange?.(next);
    },
    [trackHeightPx, onTrackHeightChange],
  );

  useEffect(() => {
    setSelectedTokenIds([]);
    setEditingTokenId(null);
  }, [transcriptProps.projectSessionNonce]);

  useEffect(() => {
    if (selectedTokenIds.length === 0) return;
    const reconciled = reconcileSelectedTokenIds(selectedTokenIds, transcriptProps.tokens);
    if (
      reconciled.length !== selectedTokenIds.length ||
      reconciled.some((id, idx) => id !== selectedTokenIds[idx])
    ) {
      setSelectedTokenIds([...reconciled]);
      if (reconciled.length === 0) {
        setEditingTokenId(null);
      }
    }
  }, [transcriptProps.tokens, selectedTokenIds]);

  const handleClearUnifiedSelection = useCallback(() => {
    setSelectedTokenIds([]);
    setEditingTokenId(null);
    waveformProps.onSelectionChange?.(null);
  }, [waveformProps]);

  const handleZoomToSelection = useCallback((startSec: number, endSec: number) => {
    setViewFocusRange({ startSec, endSec, nonce: Date.now() + Math.random() });
  }, []);

  const renderCenterWorkbench = () => (
    <>
      <AccessibleStudioLiveRegion
        isFa={isFa}
        tokens={transcriptProps.tokens}
        sampleRate={(transcriptProps.sampleRate ?? 48000) as never}
        activeSuggestionLabel={
          inspectorProps.recommendations.find((r) => r.status === 'Pending')?.id ?? null
        }
        onSeekSec={waveformProps.onSeekSec}
      />
      <WaveformCanvas {...waveformProps} viewFocusRange={viewFocusRange} />

      <div
        role="separator"
        tabIndex={0}
        aria-orientation="horizontal"
        aria-valuemin={STUDIO_SPLIT_SASH_MIN_PX}
        aria-valuemax={STUDIO_SPLIT_SASH_MAX_PX}
        aria-valuenow={trackHeightPx}
        aria-valuetext={studioSplitValueText(trackHeightPx, isFa)}
        aria-label={isFa ? 'تغییر ارتفاع تایملاین و بوم متن' : 'Resize timeline and transcript split'}
        data-testid="center-split-sash"
        onMouseDown={onStartSplitSashDrag}
        onDoubleClick={onResetTrackHeight}
        onKeyDown={handleSplitSashKeyDown}
        title={
          isFa
            ? 'کشیدن یا پیکان‌ها برای تنظیم نسبت تایملاین و متن (دابل‌کلیک: بازنشانی به 30/70)'
            : 'Drag or arrow keys to resize timeline/transcript split (Double-click: reset 30/70)'
        }
        className="hidden lg:flex avp-split-sash"
      >
        <span className="avp-split-sash-pill" />
      </div>

      <UnifiedSelectionActionBar
        isFa={isFa}
        persianDigits={Boolean(transcriptProps.persianDigits)}
        tokens={transcriptProps.tokens}
        tracks={waveformProps.tracks}
        pcmSources={waveformProps.pcmSources}
        sampleRate={transcriptProps.sampleRate}
        totalDurationSec={waveformProps.totalDurationSec}
        selectedTokenIds={selectedTokenIds}
        selection={waveformProps.selection ?? null}
        wordInteractionMode={transcriptProps.wordInteractionMode}
        deletedWordTokenIds={transcriptProps.deletedWordTokenIds}
        editingTokenId={editingTokenId}
        onStartEditSingleWord={(tokenId) => setEditingTokenId(tokenId)}
        onSaveSingleWordEdit={(tokenId, nextText) => {
          transcriptProps.onUpdateTokenDisplayText(tokenId, nextText);
          setEditingTokenId(null);
          setSelectedTokenIds([]);
        }}
        onCancelSingleWordEdit={() => setEditingTokenId(null)}
        onPlaySelectionRange={waveformProps.onPlaySelectionRange}
        onZoomToSelection={handleZoomToSelection}
        onCutSelectedWords={transcriptProps.onCutSelectedWords}
        onCutWaveformRange={waveformProps.onCutWaveformRange}
        onDeleteSelectedWords={transcriptProps.onDeleteSelectedWords}
        onRestoreWord={transcriptProps.onRestoreWord}
        onRedactSelectedWords={transcriptProps.onRedactSelectedWords}
        onWsolaTimeStretchSelectedWords={transcriptProps.onWsolaTimeStretchSelectedWords}
        onSplitToken={transcriptProps.onSplitToken}
        onMergeSelectedTokens={transcriptProps.onMergeSelectedTokens}
        onInsertTokenAfter={transcriptProps.onInsertTokenAfter}
        onClearSelection={handleClearUnifiedSelection}
      />

      <TranscriptPanel
        {...transcriptProps}
        controlledSelectedTokenIds={selectedTokenIds}
        onSelectedTokenIdsChange={(ids) => {
          setSelectedTokenIds(ids);
          if (ids.length !== 1) setEditingTokenId(null);
        }}
        onRequestEditSingleWord={(tokenId) => setEditingTokenId(tokenId)}
      />
    </>
  );

  // Mobile (<768px): Single-pane switcher that conditionally mounts ONLY the active pane
  if (viewportTier === 'mobile') {
    return (
      <>
        <div className="flex items-center px-3 py-1.5 border-b border-[var(--avp-border)] bg-[var(--avp-surface)] shrink-0">
          <div className="avp-segmented w-full">
            {(
              [
                { id: 'center', label: isFa ? 'تایملاین و متن' : 'Timeline & Text' },
                { id: 'suggestions', label: isFa ? 'پیشنهادها' : 'Suggestions' },
                { id: 'files', label: isFa ? 'فایل‌ها و افکت' : 'Files & DSP' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                data-testid={`mobile-pane-${tab.id}`}
                onClick={() => onChangeMobileStudioPane(tab.id)}
                aria-pressed={mobileStudioPane === tab.id}
                className="avp-segmented-item flex-1 min-h-[44px]"
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 min-h-0 flex flex-col bg-[var(--avp-surface)]">
          {mobileStudioPane === 'center' && renderCenterWorkbench()}
          {mobileStudioPane === 'suggestions' && showSuggestionsPanel && (
            <div className="flex-1 min-h-0 flex flex-col">
              <UnifiedEditorialInspector {...inspectorProps} />
            </div>
          )}
          {mobileStudioPane === 'files' && showFilesPanel && (
            <div className="flex-1 min-h-0 flex flex-col">
              <AuditionSideDock
                {...sideDockProps}
                collapsed={false}
                onToggleCollapse={() => onChangeMobileStudioPane('center')}
                onDockTabChange={(tab) => {
                  sideDockProps.onDockTabChange?.(tab);
                  onChangeMobileStudioPane('files');
                }}
                dspRackNode={<DspControlRack {...dspRackProps} />}
              />
            </div>
          )}
        </div>
      </>
    );
  }

  // Tablet (768px..1023px): True 2-Pane Split (Center Canvas + Compact Utility Rail with Suggestions / Files switcher)
  if (viewportTier === 'tablet') {
    const tabletSidePane: 'suggestions' | 'files' =
      mobileStudioPane === 'files' && showFilesPanel ? 'files' : 'suggestions';
    const hasTabletSide = showSuggestionsPanel || showFilesPanel;

    return (
      <div
        data-testid="tablet-two-pane-workspace"
        className="flex-1 min-h-0 flex flex-row bg-[var(--avp-surface)]"
      >
        <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-[var(--avp-surface)]">
          {renderCenterWorkbench()}
        </div>

        {hasTabletSide && (
          <aside className="w-[300px] shrink-0 h-full flex flex-col border-s border-[var(--avp-border)] bg-[var(--avp-surface)]">
            {showSuggestionsPanel && showFilesPanel && (
              <div className="px-2.5 py-1.5 border-b border-[var(--avp-border)] bg-[var(--avp-surface-shell)] shrink-0">
                <div className="avp-segmented avp-segmented-sm w-full">
                  <button
                    type="button"
                    data-testid="tablet-rail-tab-suggestions"
                    aria-pressed={tabletSidePane === 'suggestions'}
                    onClick={() => onChangeMobileStudioPane('suggestions')}
                    className="avp-segmented-item flex-1 min-h-[30px]"
                  >
                    {isFa ? 'پیشنهادها و EDL' : 'Suggestions & EDL'}
                  </button>
                  <button
                    type="button"
                    data-testid="tablet-rail-tab-files"
                    aria-pressed={tabletSidePane === 'files'}
                    onClick={() => onChangeMobileStudioPane('files')}
                    className="avp-segmented-item flex-1 min-h-[30px]"
                  >
                    {isFa ? 'فایل‌ها و افکت' : 'Files & DSP'}
                  </button>
                </div>
              </div>
            )}

            <div className="flex-1 min-h-0 flex flex-col">
              {tabletSidePane === 'suggestions' && showSuggestionsPanel ? (
                <UnifiedEditorialInspector {...inspectorProps} />
              ) : showFilesPanel ? (
                <AuditionSideDock
                  {...sideDockProps}
                  collapsed={false}
                  onToggleCollapse={() => onChangeMobileStudioPane('suggestions')}
                  dspRackNode={<DspControlRack {...dspRackProps} />}
                />
              ) : null}
            </div>
          </aside>
        )}
      </div>
    );
  }

  // Desktop (>=1024px): Full 3-Pane Split Workbench
  return (
    <div className="flex-1 min-h-0 flex flex-row">
      {showSuggestionsPanel && (
        <div
          className={`w-[272px] xl:w-[348px] shrink-0 min-w-0 h-full flex flex-col ${
            inspectorOnFlexStart ? 'order-1 border-e' : 'order-3 border-s'
          } border-[var(--avp-border)] bg-[var(--avp-surface)]`}
        >
          <UnifiedEditorialInspector {...inspectorProps} />
        </div>
      )}

      <div className="flex-1 min-w-0 order-2 h-full overflow-hidden flex flex-col bg-[var(--avp-surface)]">
        {renderCenterWorkbench()}
      </div>

      {showFilesPanel && (
        <div
          className={`${resolveLeftRailWidthClass(leftRailCollapsed, sideDockTab)} shrink-0 min-w-0 h-full flex flex-col ${
            inspectorOnFlexStart ? 'order-3 border-s' : 'order-1 border-e'
          } border-[var(--avp-border)] bg-[var(--avp-surface)] transition-[width] duration-150`}
        >
          <AuditionSideDock
            {...sideDockProps}
            dspRackNode={<DspControlRack {...dspRackProps} />}
          />
        </div>
      )}
    </div>
  );
};
