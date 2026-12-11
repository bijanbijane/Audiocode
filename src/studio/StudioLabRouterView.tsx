import React, { Suspense, lazy } from 'react';
import { LabConsoleShell } from './LabConsoleShell';
import type { WorkspaceTab } from '../components/HeaderNav';
import type {
  AudioAsset,
  ProcessingGraphEdge,
  ProcessingNodeDescriptor,
  RuntimeCapabilities,
  StorageBrokerTelemetry,
} from '../contracts/v1_2';
import type { AsrResearchLabViewProps } from '../components/AsrResearchLabModal';
import type { HamtaStudioHandoffPayload } from '../components/hamta/HamtaBenchmarkView';

// AC-05-007: Lab surfaces load via async chunks — not static initial graph.
const ProcessingGraphView = lazy(() =>
  import('../components/ProcessingGraphView').then((m) => ({ default: m.ProcessingGraphView })),
);
const StorageBrokerView = lazy(() =>
  import('../components/StorageBrokerView').then((m) => ({ default: m.StorageBrokerView })),
);
const ShahabLabView = lazy(() =>
  import('../components/ShahabLabView').then((m) => ({ default: m.ShahabLabView })),
);
const HamtaBenchmarkView = lazy(() =>
  import('../components/hamta/HamtaBenchmarkView').then((m) => ({ default: m.HamtaBenchmarkView })),
);
const AsrResearchLabView = lazy(() =>
  import('../components/AsrResearchLabModal').then((m) => ({ default: m.AsrResearchLabView })),
);
const SpeechSecurityView = lazy(() =>
  import('../components/SpeechSecurityModal').then((m) => ({ default: m.SpeechSecurityView })),
);
const DeveloperPlatformPortalView = lazy(() =>
  import('../components/DeveloperPlatformPortalModal').then((m) => ({
    default: m.DeveloperPlatformPortalView,
  })),
);

export interface StudioLabRouterViewProps {
  activeTab: Exclude<WorkspaceTab, 'studio'>;
  onSelectTab: (tab: Exclude<WorkspaceTab, 'studio'>) => void;
  graphNodes: ProcessingNodeDescriptor[];
  graphEdges: ProcessingGraphEdge[];
  sampleRate: number;
  resamplerStats: React.ComponentProps<typeof ProcessingGraphView>['resamplerStats'];
  onToggleNodeBypass: (nodeId: string) => void;
  capabilities: RuntimeCapabilities;
  telemetry: StorageBrokerTelemetry;
  assets: Record<string, AudioAsset>;
  isTestingLru: boolean;
  onRunBrokerConcurrencyTest: () => void;
  onSimulateLruCacheFill: () => void;
  researchLabProps?: Omit<
    AsrResearchLabViewProps,
    'isActive' | 'onClose' | 'embedded'
  >;
  onOpenBenchmarkSampleInStudio?: (
    payload: HamtaStudioHandoffPayload,
  ) => Promise<void> | void;
  onNavigateStudio?: () => void;
  locale: 'fa' | 'en';
  persianDigits: boolean;
}

function LabLoadingFallback({ locale }: { locale: 'fa' | 'en' }) {
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="lab-lazy-loading"
      className="p-6 text-sm text-[var(--avp-text-secondary)]"
    >
      {locale === 'fa' ? 'در حال بارگذاری ابزار آزمایشگاه…' : 'Loading lab tool…'}
    </div>
  );
}

export const StudioLabRouterView: React.FC<StudioLabRouterViewProps> = ({
  activeTab,
  onSelectTab,
  graphNodes,
  graphEdges,
  sampleRate,
  resamplerStats,
  onToggleNodeBypass,
  capabilities,
  telemetry,
  assets,
  isTestingLru,
  onRunBrokerConcurrencyTest,
  onSimulateLruCacheFill,
  researchLabProps,
  onOpenBenchmarkSampleInStudio,
  onNavigateStudio,
  locale,
  persianDigits,
}) => {
  return (
    <LabConsoleShell
      activeTab={activeTab}
      onSelectTab={onSelectTab}
      onNavigateStudio={onNavigateStudio}
      locale={locale}
    >
      <Suspense fallback={<LabLoadingFallback locale={locale} />}>
        {activeTab === 'graph' && (
          <ProcessingGraphView
            nodes={graphNodes}
            edges={graphEdges}
            sampleRate={sampleRate}
            resamplerStats={resamplerStats}
            onToggleNodeBypass={onToggleNodeBypass}
            locale={locale}
            persianDigits={persianDigits}
          />
        )}

        {activeTab === 'storage' && (
          <StorageBrokerView
            capabilities={capabilities}
            telemetry={telemetry}
            assets={assets}
            isTestingLru={isTestingLru}
            onRunBrokerConcurrencyTest={onRunBrokerConcurrencyTest}
            onSimulateLruCacheFill={onSimulateLruCacheFill}
            locale={locale}
            persianDigits={persianDigits}
          />
        )}

        {activeTab === 'shahab' && (
          <ShahabLabView locale={locale} persianDigits={persianDigits} />
        )}

        {activeTab === 'hamta-benchmark' && (
          <HamtaBenchmarkView
            locale={locale}
            persianDigits={persianDigits}
            onOpenInStudio={onOpenBenchmarkSampleInStudio}
          />
        )}

        {activeTab === 'research' && (
          <AsrResearchLabView
            embedded
            isActive
            studioPcm={researchLabProps?.studioPcm ?? null}
            studioSampleRate={researchLabProps?.studioSampleRate ?? sampleRate}
            referenceTranscript={researchLabProps?.referenceTranscript ?? ''}
            modelManager={researchLabProps?.modelManager}
            locale={locale}
            persianDigits={persianDigits}
          />
        )}

        {activeTab === 'security' && (
          <SpeechSecurityView
            embedded
            isActive
            locale={locale}
            persianDigits={persianDigits}
          />
        )}

        {activeTab === 'portal' && (
          <DeveloperPlatformPortalView
            embedded
            isActive
            locale={locale}
          />
        )}
      </Suspense>
    </LabConsoleShell>
  );
};
