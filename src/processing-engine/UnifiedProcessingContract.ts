export type ExecutionMode = 'LOCAL' | 'CLOUD';
export type ProcessingExecutionTarget = 'LOCAL_ONLY' | 'BROWSER_WASM' | 'NATIVE_COMPANION';

export type UnifiedProcessingErrorCode =
  | 'INVALID_PROCESSING_REQUEST'
  | 'UNSUPPORTED_AUDIO_FORMAT'
  | 'PROVIDER_AUTHENTICATION_FAILED'
  | 'PROVIDER_RATE_LIMITED'
  | 'PROVIDER_TIMEOUT'
  | 'PROCESSING_CANCELLED'
  | 'PROCESSING_RESOURCE_LIMIT_EXCEEDED'
  | 'LOCAL_RUNTIME_UNAVAILABLE'
  | 'CLOUD_PROVIDER_UNAVAILABLE'
  | 'PROCESSING_FAILED';

export interface UnifiedProcessingErrorPayload {
  readonly code: UnifiedProcessingErrorCode;
  readonly messageEn: string;
  readonly messageFa: string;
  readonly retryable: boolean;
}

export class UnifiedProcessingError extends Error {
  public readonly code: UnifiedProcessingErrorCode;
  public readonly messageFa: string;
  public readonly retryable: boolean;

  constructor(params: {
    readonly code: UnifiedProcessingErrorCode;
    readonly message: string;
    readonly messageFa?: string;
    readonly retryable?: boolean;
  }) {
    super(params.message);
    this.name = 'UnifiedProcessingError';
    this.code = params.code;
    this.messageFa = params.messageFa ?? params.message;
    this.retryable = Boolean(params.retryable);
  }

  public toPayload(): UnifiedProcessingErrorPayload {
    return {
      code: this.code,
      messageEn: this.message,
      messageFa: this.messageFa,
      retryable: this.retryable,
    };
  }
}

export interface UnifiedProcessingRequest {
  readonly requestId?: string;
  readonly operation: string;
  readonly mode?: ExecutionMode;
  readonly sampleRate?: number;
  readonly payload?: Record<string, unknown>;
}

export interface UnifiedProcessingResult {
  readonly requestId: string;
  readonly operation: string;
  readonly mode: 'LOCAL';
  readonly ok: boolean;
  readonly modelId: string | null;
  readonly latencyMs: number;
  readonly output: Record<string, unknown>;
}
