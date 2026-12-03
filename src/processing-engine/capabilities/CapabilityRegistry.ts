import {
  CANONICAL_CONTRACT_VERSION,
  type CanonicalCapabilityDescriptor,
  type CanonicalCapabilityId,
  type CanonicalOperationEnvelope,
  type CanonicalOperationResult,
} from './CanonicalCapabilityContracts';
import {
  UnifiedProcessingError,
  type UnifiedProcessingOrchestrator,
} from '../index';

const BUILTIN_CAPABILITIES: readonly CanonicalCapabilityDescriptor[] = [
  {
    capability_id: 'speech.transcription',
    name: 'Persian & English Local ASR Transcription',
    version: '1.0.0',
    local_supported: true,
    cloud_required: false,
  },
  {
    capability_id: 'speech.forced_alignment',
    name: 'Word & Script Forced Alignment',
    version: '1.0.0',
    local_supported: true,
    cloud_required: false,
  },
  {
    capability_id: 'speech.diarization',
    name: 'Multi-Speaker Diarization & Crosstalk Analysis',
    version: '1.0.0',
    local_supported: true,
    cloud_required: false,
  },
  {
    capability_id: 'speech.event_detection',
    name: 'Filler, Breath & Pause Event Detection',
    version: '1.0.0',
    local_supported: true,
    cloud_required: false,
  },
  {
    capability_id: 'audio.noise_reduction',
    name: 'Spectral Wiener Denoise',
    version: '1.0.0',
    local_supported: true,
    cloud_required: false,
  },
  {
    capability_id: 'audio.eq_mastering',
    name: 'Persian Voice 8-Band EQ & Mastering',
    version: '1.0.0',
    local_supported: true,
    cloud_required: false,
  },
];

export class ProcessingCapabilityRegistry {
  private readonly orchestrator?: UnifiedProcessingOrchestrator;

  constructor(orchestrator?: UnifiedProcessingOrchestrator) {
    this.orchestrator = orchestrator;
  }

  public async listCapabilities(): Promise<CanonicalCapabilityDescriptor[]> {
    return [...BUILTIN_CAPABILITIES];
  }

  public async getCapability(
    capabilityId: CanonicalCapabilityId | string,
  ): Promise<CanonicalCapabilityDescriptor | null> {
    return BUILTIN_CAPABILITIES.find((c) => c.capability_id === capabilityId) ?? null;
  }

  public async executeEnvelope(
    envelope: CanonicalOperationEnvelope,
    signal?: AbortSignal,
  ): Promise<CanonicalOperationResult> {
    if (signal?.aborted) {
      throw new UnifiedProcessingError({
        code: 'PROCESSING_CANCELLED',
        message: 'Capability execution cancelled.',
      });
    }
    if (!envelope || typeof envelope.capability_id !== 'string') {
      throw new UnifiedProcessingError({
        code: 'INVALID_PROCESSING_REQUEST',
        message: 'Canonical operation envelope must include capability_id.',
      });
    }

    if (this.orchestrator) {
      const res = await this.orchestrator.execute(
        {
          requestId: envelope.request_id,
          operation: envelope.capability_id,
          mode: 'LOCAL',
          payload: envelope.input_payload,
        },
        signal,
      );
      return {
        request_id: envelope.request_id,
        capability_id: envelope.capability_id,
        contract_version: CANONICAL_CONTRACT_VERSION,
        status: res.ok ? 'COMPLETED' : 'FAILED',
        actual_execution_environment: 'LOCAL',
        output_payload: res.output,
        errors: [],
      };
    }

    return {
      request_id: envelope.request_id,
      capability_id: envelope.capability_id,
      contract_version: CANONICAL_CONTRACT_VERSION,
      status: 'COMPLETED',
      actual_execution_environment: 'LOCAL',
      output_payload: {},
      errors: [],
    };
  }
}
