import React from 'react';
import { AuditionSideDock, type AuditionDockTabId } from '../components/AuditionSideDock';
import { DspControlRack } from '../components/DspControlRack';
import { WaveformCanvas } from '../components/WaveformCanvas';
import { TranscriptPanel } from '../components/TranscriptPanel';
import { UnifiedEditorialInspector } from '../components/UnifiedEditorialInspector';

export type MobileStudioPaneId = 'center' | 'suggestions' | 'files';

export interface StudioMainWorkspaceProps {
  isFa: boolean;
  mobileStudioPane: MobileStudioPaneId;
  onChangeMobileStudioPane: (pane: MobileStudioPaneId) => void;
  showSuggestionsPanel: boolean;
  showFilesPanel: boolean;
  inspectorOnFlexStart: boolean;
  leftRailCollapsed: boolean;
  sideDockTab: AuditionDockTabId;
  onStartSplitSashDrag: (e: React.MouseEvent<HTMLDivElement>) => void;
  onResetTrackHeight: () => void;
  inspectorProps: React.ComponentProps<typeof UnifiedEditorialInspector>;
  waveformProps: React.ComponentProps<typeof WaveformCanvas>;
  transcriptProps: React.ComponentProps<typeof TranscriptPanel>;
  sideDockProps: Omit<React.ComponentProps<typeof AuditionSideDock>, 'dspRackNode'>;
  dspRackProps: React.ComponentProps<typeof DspControlRack>;
}

export const StudioMainWorkspace: React.FC<StudioMainWorkspaceProps> = ({
  isFa,
  mobileStudioPane,
  onChangeMobileStudioPane,
  showSuggestionsPanel,
  showFilesPanel,
  inspectorOnFlexStart,
  leftRailCollapsed,
  onStartSplitSashDrag,
  onResetTrackHeight,
  inspectorProps,
  waveformProps,
  transcriptProps,
  sideDockProps,
  dspRackProps,
}) => {
  const showDesktopSideDock = showFilesPanel;
  const showDesktopInspector = showSuggestionsPanel;

  const inspectorNode = showDesktopInspector ? (
    <aside
      aria-label={isFa ? 'پنل پیشنهادهای تدوین' : 'Editorial Inspector'}
      className={`${
        mobileStudioPane === 'suggestions' ? 'flex' : 'hidden lg:flex'
      } flex-col min-h-0 w-full lg:w-[320px] xl:w-[360px] shrink-0 border-[var(--avp-border)] bg-[var(--avp-surface)] ${
        inspectorOnFlexStart ? 'lg:border-e' : 'lg:border-s'
      }`}
    >
      <UnifiedEditorialInspector {...inspectorProps} />
    </aside>
  ) : null;

  const sideDockNode = showDesktopSideDock ? (
    <div
      className={`${
        mobileStudioPane === 'files' ? 'flex' : 'hidden lg:flex'
      } flex-col min-h-0 shrink-0 ${leftRailCollapsed ? 'w-full lg:w-auto' : 'w-full lg:w-[272px]'}`}
    >
      <AuditionSideDock
        {...sideDockProps}
        dspRackNode={<DspControlRack {...dspRackProps} />}
      />
    </div>
  ) : null;

  const centerWorkbench = (
    <section
      aria-label={isFa ? 'محیط ویرایش صوت و متن' : 'Waveform and Transcript Workbench'}
      className={`${
        mobileStudioPane === 'center' ? 'flex' : 'hidden lg:flex'
      } flex-1 min-w-0 min-h-0 flex-col bg-[var(--avp-bg)]`}
    >
      <div className="shrink-0">
        <WaveformCanvas {...waveformProps} />
      </div>

      {/* Horizontal Split Sash between Waveform and Transcript */}
      <div
        role="separator"
        aria-orientation="horizontal"
        tabIndex={0}
        title={
          isFa
            ? 'بکشید برای تغییر ارتفاع موج صوتی (دوبار کلیک برای بازنشانی)'
            : 'Drag to resize waveform height (double-click to reset)'
        }
        onMouseDown={onStartSplitSashDrag}
        onDoubleClick={onResetTrackHeight}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onResetTrackHeight();
          }
        }}
        className="h-2 shrink-0 bg-[var(--avp-surface-shell)] border-y border-[var(--avp-border)] hover:bg-[var(--avp-accent-soft)] cursor-row-resize flex items-center justify-center transition-colors"
      >
        <span className="w-10 h-0.5 rounded-full bg-[var(--avp-border)]" />
      </div>

      <div className="flex-1 min-h-0 flex flex-col">
        <TranscriptPanel {...transcriptProps} />
      </div>
    </section>
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col w-full">
      {/* Compact Mobile / Tablet Pane Switcher */}
      <div
        role="tablist"
        aria-label={isFa ? 'تغییر نمای استودیو در صفحه‌کوچک' : 'Mobile studio pane switcher'}
        className="flex lg:hidden items-center gap-1 px-3 py-1.5 border-b border-[var(--avp-border)] bg-[var(--avp-surface-shell)] shrink-0"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobileStudioPane === 'center'}
          onClick={() => onChangeMobileStudioPane('center')}
          className={`flex-1 min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
            mobileStudioPane === 'center'
              ? 'bg-[var(--avp-accent-soft)] text-[var(--avp-accent-text)] border border-[var(--avp-accent)]/35'
              : 'text-[var(--avp-text-secondary)] hover:bg-[var(--avp-hover)]'
          }`}
        >
          {isFa ? 'موج و متن' : 'Waveform & Script'}
        </button>
        {showSuggestionsPanel && (
          <button
            type="button"
            role="tab"
            aria-selected={mobileStudioPane === 'suggestions'}
            onClick={() => onChangeMobileStudioPane('suggestions')}
            className={`flex-1 min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              mobileStudioPane === 'suggestions'
                ? 'bg-[var(--avp-accent-soft)] text-[var(--avp-accent-text)] border border-[var(--avp-accent)]/35'
                : 'text-[var(--avp-text-secondary)] hover:bg-[var(--avp-hover)]'
            }`}
          >
            {isFa ? 'پیشنهادها و EDL' : 'Suggestions & EDL'}
          </button>
        )}
        {showFilesPanel && (
          <button
            type="button"
            role="tab"
            aria-selected={mobileStudioPane === 'files'}
            onClick={() => onChangeMobileStudioPane('files')}
            className={`flex-1 min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              mobileStudioPane === 'files'
                ? 'bg-[var(--avp-accent-soft)] text-[var(--avp-accent-text)] border border-[var(--avp-accent)]/35'
                : 'text-[var(--avp-text-secondary)] hover:bg-[var(--avp-hover)]'
            }`}
          >
            {isFa ? 'فایل‌ها و افکت‌ها' : 'Files & DSP'}
          </button>
        )}
      </div>

      {/* Desktop Edge-to-Edge Split Pane */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {inspectorOnFlexStart ? (
          <>
            {inspectorNode}
            {centerWorkbench}
            {sideDockNode}
          </>
        ) : (
          <>
            {sideDockNode}
            {centerWorkbench}
            {inspectorNode}
          </>
        )}
      </div>
    </div>
  );
};
