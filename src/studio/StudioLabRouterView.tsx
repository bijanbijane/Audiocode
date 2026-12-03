import React from 'react';
import type {
  AudioAsset,
  ProcessingGraphEdge,
  ProcessingNodeDescriptor,
  RuntimeCapabilities,
  StorageBrokerTelemetry,
} from '../contracts/v1_2';
import type { WorkspaceTab } from '../components/HeaderNav';
import type { WorkflowLocale } from '../workflow/StudioWorkflowController';
import { ProcessingGraphView } from '../components/ProcessingGraphView';
import { StorageBrokerView } from '../components/StorageBrokerView';
import { ShahabLabView } from '../components/ShahabLabView';

export interface StudioLabRouterViewProps {
  activeTab: WorkspaceTab;
  graphNodes: ProcessingNodeDescriptor[];
  graphEdges: ProcessingGraphEdge[];
  sampleRate: number;
  resamplerStats: {
    inputSampleRate: number;
    outputSampleRate: number;
    cutoffHz: number;
    filterTaps: number;
    aliasingAttenuationDb: number;
    downsampledLength: number;
  };
  onToggleNodeBypass: (nodeId: string) => void;
  capabilities: RuntimeCapabilities;
  telemetry: StorageBrokerTelemetry;
  assets: Record<string, AudioAsset>;
  isTestingLru?: boolean;
  onRunBrokerConcurrencyTest: () => void;
  onSimulateLruCacheFill: () => void;
  locale: WorkflowLocale;
  persianDigits?: boolean;
}

export const StudioLabRouterView: React.FC<StudioLabRouterViewProps> = ({
  activeTab,
  graphNodes,
  graphEdges,
  sampleRate,
  resamplerStats,
  onToggleNodeBypass,
  capabilities,
  telemetry,
  assets,
  isTestingLru = false,
  onRunBrokerConcurrencyTest,
  onSimulateLruCacheFill,
  locale,
  persianDigits = false,
}) => {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-5 max-w-[1440px] w-full mx-auto">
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
    </div>
  );
};
