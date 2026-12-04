import type { DomainProfileName } from '../ai-engine/asr/IndependentAsrModelDevelopmentEngine';
import type { PublicModelAvailability } from './PlatformContractsAndSchemas';
import type { PublicAudioArtifact } from './PublicAudioArtifactIngest';

export interface PublicModelReadiness {
  readonly modelId: string;
  readonly modelVersion: string;
  readonly availability: PublicModelAvailability;
  readonly ready: boolean;
  readonly reason: string;
  readonly timestampsSupported: boolean;
  readonly diarizationSupported: boolean;
  readonly backendEngine?: string;
  readonly modelDigestSha256?: string;
}

export interface PublicInferenceExecutionRequest {
  readonly modelId: string;
  readonly language: 'auto' | 'fa' | 'en' | 'fa-en';
  readonly domainProfile: DomainProfileName;
  readonly timestamps: boolean;
  readonly diarization: boolean;
  readonly abortSignal?: AbortSignal;
}

export interface PublicInferenceSegment {
  readonly startMs: number;
  readonly endMs: number;
  readonly text: string;
  readonly confidence?: number;
}

export interface PublicInferenceExecutionResult {
  readonly provenance: 'MODEL_INFERENCE';
  readonly modelId: string;
  readonly modelVersion: string;
  readonly modelDigestSha256: string;
  readonly backendEngine: string;
  readonly rawText: string;
  readonly normalizedText: string;
  readonly segments?: PublicInferenceSegment[];
  readonly processedSamples16k: number;
  readonly timestampsAvailable: boolean;
  readonly diarizationAvailable: boolean;
}

export interface PublicAsrInferenceExecutor {
  getModelReadiness(modelId: string): Promise<PublicModelReadiness>;
  transcribe(
    artifact: PublicAudioArtifact,
    request: PublicInferenceExecutionRequest,
  ): Promise<PublicInferenceExecutionResult>;
}
