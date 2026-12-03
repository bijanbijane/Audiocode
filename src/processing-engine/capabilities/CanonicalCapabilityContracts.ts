export const CANONICAL_CONTRACT_VERSION = '2.0.0' as const;

export type CanonicalCapabilityId =
  | 'speech.transcription'
  | 'speech.forced_alignment'
  | 'speech.diarization'
  | 'speech.event_detection'
  | 'audio.noise_reduction'
  | 'audio.eq_mastering';

export interface CanonicalOperationEnvelope {
  readonly request_id: string;
  readonly capability_id: CanonicalCapabilityId | string;
  readonly operation_version: string;
  readonly contract_version: string;
  readonly project_id: string;
  readonly project_revision: number;
  readonly media_references: readonly string[];
  readonly input_payload: Record<string, unknown>;
  readonly configuration: Record<string, unknown>;
  readonly execution_policy: 'LOCAL_ONLY' | 'AUTO_LOCAL' | 'HYBRID';
  readonly requested_model_policy: string;
  readonly idempotency_key: string;
  readonly created_at: string;
  readonly correlation_id: string;
}

export interface CanonicalOperationResult {
  readonly request_id: string;
  readonly capability_id: string;
  readonly contract_version: string;
  readonly status: 'COMPLETED' | 'FAILED' | 'CANCELLED';
  readonly actual_execution_environment: 'LOCAL' | 'BROWSER' | 'COMPANION';
  readonly output_payload?: Record<string, unknown>;
  readonly errors: readonly { readonly code: string; readonly message: string }[];
}

export interface CanonicalCapabilityDescriptor {
  readonly capability_id: CanonicalCapabilityId;
  readonly name: string;
  readonly version: string;
  readonly local_supported: boolean;
  readonly cloud_required: false;
}
