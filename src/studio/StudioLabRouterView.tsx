import React from 'react';
import { ProcessingGraphView } from '../components/ProcessingGraphView';
import { StorageBrokerView } from '../components/StorageBrokerView';
import { ShahabLabView } from '../components/ShahabLabView';
import {
  HamtaBenchmarkView,
  type HamtaStudioHandoffPayload,
} from '../components/hamta/HamtaBenchmarkView';
import {
  AsrResearchLabView,
  type AsrResearchLabViewProps,
} from '../components/AsrResearchLabModal';
import { SpeechSecurityView } from '../components/SpeechSecurityModal';
import { DeveloperPlatformPortalView } from '../components/DeveloperPlatformPortalModal';
import { LabConsoleShell } from './LabConsoleShell';
import type { WorkspaceTab } from '../components/HeaderNav';
import type {
  AudioAsset,
  ProcessingGraphEdge,
  ProcessingNodeDescriptor,
  RuntimeCapabilities,
  StorageBrokerTelemetry,
} from '../contracts/v1_2';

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
    </LabConsoleShell>
  );
};
