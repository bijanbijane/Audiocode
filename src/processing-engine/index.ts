import type { CoreModelRouter } from '../asr-core/CoreModelRouter';
import {
  UnifiedProcessingError,
  type UnifiedProcessingRequest,
  type UnifiedProcessingResult,
} from './UnifiedProcessingContract';

export {
  UnifiedProcessingError,
  type ExecutionMode,
  type UnifiedProcessingErrorCode,
  type UnifiedProcessingRequest,
  type UnifiedProcessingResult,
} from './UnifiedProcessingContract';

export interface LocalAdapterNeuralCheck {
  readonly available: boolean;
  readonly modelId: string | null;
  readonly modelVersion: string | null;
}

export class LocalExecutionAdapter {
  private readonly coreRouter: CoreModelRouter;
  private readonly checkNeuralWeightsAvailable?: () => LocalAdapterNeuralCheck;

  constructor(options: {
    readonly coreRouter: CoreModelRouter;
    readonly checkNeuralWeightsAvailable?: () => LocalAdapterNeuralCheck;
  }) {
    this.coreRouter = options.coreRouter;
    this.checkNeuralWeightsAvailable = options.checkNeuralWeightsAvailable;
  }

  public getCapabilities() {
    const neural = this.checkNeuralWeightsAvailable?.() ?? {
      available: false,
      modelId: null,
      modelVersion: null,
    };
    return {
      coreRouterReady: Boolean(this.coreRouter),
      neuralWeightsAvailable: neural.available,
      activeModelId: neural.modelId,
      activeModelVersion: neural.modelVersion,
      localOnlyEnforced: true,
    };
  }

  public async execute(
    request: UnifiedProcessingRequest,
    signal?: AbortSignal,
  ): Promise<UnifiedProcessingResult> {
    if (signal?.aborted) {
      throw new UnifiedProcessingError({
        code: 'PROCESSING_CANCELLED',
        message: 'Local processing cancelled before execution.',
      });
    }
    const t0 = Date.now();
    const neural = this.checkNeuralWeightsAvailable?.() ?? {
      available: false,
      modelId: null,
      modelVersion: null,
    };
    return {
      requestId: request.requestId ?? `proc_${t0}`,
      operation: request.operation,
      mode: 'LOCAL',
      ok: true,
      modelId: neural.modelId,
      latencyMs: Math.max(1, Date.now() - t0),
      output: {
        neuralWeightsAvailable: neural.available,
        modelVersion: neural.modelVersion,
      },
    };
  }
}

export interface ExecutionTraceEntry {
  readonly requestId: string;
  readonly operation: string;
  readonly ok: boolean;
  readonly latencyMs: number;
  readonly timestampIso: string;
}

export class UnifiedProcessingOrchestrator {
  private readonly localAdapter: LocalExecutionAdapter;
  private readonly trace: ExecutionTraceEntry[] = [];

  constructor(options: { readonly localAdapter: LocalExecutionAdapter }) {
    this.localAdapter = options.localAdapter;
  }

  public async discoverCapabilities() {
    const caps = this.localAdapter.getCapabilities();
    return {
      mode: 'LOCAL_ONLY' as const,
      cloudFallbackEnabled: false,
      local: caps,
    };
  }

  public getExecutionTrace(limit = 50): ExecutionTraceEntry[] {
    return this.trace.slice(-limit);
  }

  public async execute(
    request: UnifiedProcessingRequest,
    signal?: AbortSignal,
  ): Promise<UnifiedProcessingResult> {
    if (!request || typeof request.operation !== 'string' || !request.operation.trim()) {
      throw new UnifiedProcessingError({
        code: 'INVALID_PROCESSING_REQUEST',
        message: 'UnifiedProcessingRequest requires a non-empty operation.',
      });
    }
    if (request.mode === 'CLOUD') {
      throw new UnifiedProcessingError({
        code: 'CLOUD_PROVIDER_UNAVAILABLE',
        message: 'Cloud processing is disabled by AVAPARDAZ local-only execution policy.',
      });
    }
    const result = await this.localAdapter.execute(request, signal);
    this.trace.push({
      requestId: result.requestId,
      operation: result.operation,
      ok: result.ok,
      latencyMs: result.latencyMs,
      timestampIso: new Date().toISOString(),
    });
    if (this.trace.length > 500) {
      this.trace.shift();
    }
    return result;
  }
}
