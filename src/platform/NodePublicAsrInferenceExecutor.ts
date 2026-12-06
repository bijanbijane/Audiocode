import { normalizePersianTranscript } from '../ai-engine/PersianTextNormalizer';
import { LocalSherpaNeuralEngine } from '../asr-core/LocalSherpaNeuralEngine';
import { SHAHAB_FA_LITE_MANIFEST } from '../asr-core/ShahabModelManifest';
import type { PublicAudioArtifact } from './PublicAudioArtifactIngest';
import type {
  PublicAsrInferenceExecutor,
  PublicInferenceExecutionRequest,
  PublicInferenceExecutionResult,
  PublicInferenceSegment,
  PublicModelReadiness,
} from './PublicAsrInferenceExecutor';

export class PublicInferenceExecutionError extends Error {
  public readonly code: 'PROVIDER_UNAVAILABLE' | 'AUDIO_DECODE_FAILED' | 'INFERENCE_FAILED';
  public readonly httpStatus: number;
  public readonly retryable: boolean;

  constructor(params: {
    code: 'PROVIDER_UNAVAILABLE' | 'AUDIO_DECODE_FAILED' | 'INFERENCE_FAILED';
    message: string;
    httpStatus?: number;
    retryable?: boolean;
  }) {
    super(params.message);
    this.name = 'PublicInferenceExecutionError';
    this.code = params.code;
    this.httpStatus = params.httpStatus ?? (params.code === 'PROVIDER_UNAVAILABLE' ? 503 : 500);
    this.retryable = params.retryable ?? false;
  }
}

export interface NodeAsrBackendSpec {
  readonly modelId: string;
  readonly modelVersion: string;
  readonly modelDigestSha256: string;
  readonly backendEngine: string;
  readonly integrityVerified: boolean;
  readonly runtimeReady: boolean;
  readonly timestampsSupported: boolean;
  readonly diarizationSupported: boolean;
  readonly transcribeWindow: (params: {
    readonly pcm16kMono: Float32Array;
    readonly windowStartSample: number;
    readonly windowEndSample: number;
    readonly language: 'auto' | 'fa' | 'en' | 'fa-en';
    readonly abortSignal?: AbortSignal;
  }) => Promise<{
    readonly rawText: string;
    readonly segments?: readonly PublicInferenceSegment[];
  }>;
}

export type ProvisionedAsrWindowRunner = NodeAsrBackendSpec;

const SYNTHETIC_PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  /^\[?(?:mock|placeholder|dummy|synthetic|stub|simulated)[\s_-]/i,
  /^sample\s+transcript\b/i,
  /^lorem\s+ipsum\b/i,
  /^(?:todo|tbd|n\/a)$/i,
];

export function isSyntheticPlaceholderText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  return SYNTHETIC_PLACEHOLDER_PATTERNS.some((rx) => rx.test(trimmed));
}

export class NodePublicAsrInferenceExecutor implements PublicAsrInferenceExecutor {
  private readonly adapters = new Map<string, NodeAsrBackendSpec>();
  private readonly neuralEngine: LocalSherpaNeuralEngine | null;

  constructor(backends?: readonly NodeAsrBackendSpec[], neuralEngine?: LocalSherpaNeuralEngine) {
    for (const spec of backends ?? []) {
      this.adapters.set(spec.modelId, spec);
    }
    this.neuralEngine = backends && backends.length > 0 ? null : neuralEngine ?? new LocalSherpaNeuralEngine();
  }

  public async getModelReadiness(modelId: string): Promise<PublicModelReadiness> {
    const registered = this.adapters.get(modelId);
    if (registered) {
      if (!registered.integrityVerified) {
        return {
          modelId,
          modelVersion: registered.modelVersion,
          availability: 'MODEL_INTEGRITY_FAILURE',
          ready: false,
          reason: `Model "${modelId}" failed integrity verification.`,
          timestampsSupported: false,
          diarizationSupported: false,
          backendEngine: registered.backendEngine,
          modelDigestSha256: registered.modelDigestSha256,
        };
      }
      if (!registered.runtimeReady) {
        return {
          modelId,
          modelVersion: registered.modelVersion,
          availability: 'MODEL_NOT_READY',
          ready: false,
          reason: `Runtime for model "${modelId}" is not ready.`,
          timestampsSupported: false,
          diarizationSupported: false,
          backendEngine: registered.backendEngine,
          modelDigestSha256: registered.modelDigestSha256,
        };
      }
      return {
        modelId,
        modelVersion: registered.modelVersion,
        availability: 'AVAILABLE_NOW',
        ready: true,
        reason: 'Verified ASR backend ready for local inference.',
        timestampsSupported: registered.timestampsSupported,
        diarizationSupported: registered.diarizationSupported,
        backendEngine: registered.backendEngine,
        modelDigestSha256: registered.modelDigestSha256,
      };
    }

    if (this.neuralEngine) {
      const status = this.neuralEngine.getStatus();
      const installed =
        status.installedModels.find((m) => m.modelId === modelId) ??
        status.installedModels.find((m) => m.modelId === SHAHAB_FA_LITE_MANIFEST.provenance.upstreamModelId);
      if (!installed) {
        return {
          modelId,
          modelVersion: 'unknown',
          availability: 'MODEL_NOT_INSTALLED',
          ready: false,
          reason: `No verified neural weights installed in container for "${modelId}".`,
          timestampsSupported: false,
          diarizationSupported: false,
        };
      }
      if (!installed.integrityVerified) {
        return {
          modelId,
          modelVersion: installed.quantization,
          availability: 'MODEL_INTEGRITY_FAILURE',
          ready: false,
          reason: `Installed artifacts for "${installed.modelId}" failed SHA-256 verification.`,
          timestampsSupported: false,
          diarizationSupported: false,
        };
      }
      if (!status.available) {
        return {
          modelId,
          modelVersion: installed.quantization,
          availability: 'MODEL_NOT_READY',
          ready: false,
          reason: 'Sherpa-ONNX native worker binary or runtime unavailable.',
          timestampsSupported: false,
          diarizationSupported: false,
        };
      }
      return {
        modelId,
        modelVersion: SHAHAB_FA_LITE_MANIFEST.version,
        availability: 'AVAILABLE_NOW',
        ready: true,
        reason: 'Verified local Sherpa-ONNX runtime ready.',
        timestampsSupported: false,
        diarizationSupported: false,
        backendEngine: 'sherpa-onnx-cpu',
        modelDigestSha256: SHAHAB_FA_LITE_MANIFEST.files[0].sha256Hex,
      };
    }

    return {
      modelId,
      modelVersion: 'unknown',
      availability: 'MODEL_NOT_INSTALLED',
      ready: false,
      reason: `Model "${modelId}" is not provisioned in this container.`,
      timestampsSupported: false,
      diarizationSupported: false,
    };
  }

  public async transcribe(
    artifact: PublicAudioArtifact,
    request: PublicInferenceExecutionRequest,
  ): Promise<PublicInferenceExecutionResult> {
    if (request.abortSignal?.aborted) {
      throw new PublicInferenceExecutionError({
        code: 'PROVIDER_UNAVAILABLE',
        message: 'Transcription cancelled before execution.',
        httpStatus: 499,
      });
    }

    const registered = this.adapters.get(request.modelId);
    if (registered) {
      if (!registered.integrityVerified || !registered.runtimeReady) {
        throw new PublicInferenceExecutionError({
          code: 'PROVIDER_UNAVAILABLE',
          message: `Model "${request.modelId}" is not ready for execution.`,
          httpStatus: 503,
        });
      }
      const totalSamples = artifact.pcm16kMono.length;
      const windowSamples = 25 * 16000;
      const stepSamples = 22 * 16000;
      const rawTexts: string[] = [];
      const mergedSegments: PublicInferenceSegment[] = [];
      for (let windowStart = 0; windowStart < totalSamples; windowStart += stepSamples) {
        if (request.abortSignal?.aborted) {
          throw new PublicInferenceExecutionError({
            code: 'INFERENCE_FAILED',
            message: 'Transcription cancelled during window execution.',
            httpStatus: 499,
          });
        }
        const windowEnd = Math.min(totalSamples, windowStart + windowSamples);
        const out = await registered.transcribeWindow({
          pcm16kMono: artifact.pcm16kMono.subarray(windowStart, windowEnd),
          windowStartSample: windowStart,
          windowEndSample: windowEnd,
          language: request.language,
          abortSignal: request.abortSignal,
        });
        if (request.abortSignal?.aborted) {
          throw new PublicInferenceExecutionError({
            code: 'INFERENCE_FAILED',
            message: 'Transcription cancelled during window execution.',
            httpStatus: 499,
          });
        }
        if (out.rawText.trim()) rawTexts.push(out.rawText.trim());
        for (const segment of out.segments ?? []) {
          mergedSegments.push(segment);
        }
        if (windowEnd >= totalSamples) break;
      }
      const rawText = rawTexts.join(' ').trim();
      const normalizedText = normalizePersianTranscript(rawText, 'normalized');
      return {
        provenance: 'MODEL_INFERENCE',
        modelId: request.modelId,
        modelVersion: registered.modelVersion,
        modelDigestSha256: registered.modelDigestSha256,
        backendEngine: registered.backendEngine,
        rawText,
        normalizedText,
        segments: mergedSegments.length > 0 ? mergedSegments : undefined,
        processedSamples16k: totalSamples,
        timestampsAvailable: Boolean(request.timestamps && registered.timestampsSupported),
        diarizationAvailable: Boolean(request.diarization && registered.diarizationSupported),
      };
    }

    if (this.neuralEngine) {
      const readiness = await this.getModelReadiness(request.modelId);
      if (!readiness.ready) {
        throw new PublicInferenceExecutionError({
          code: 'PROVIDER_UNAVAILABLE',
          message: readiness.reason,
          httpStatus: 503,
        });
      }
      if (!artifact.tempFilePath) {
        throw new PublicInferenceExecutionError({
          code: 'AUDIO_DECODE_FAILED',
          message: 'Native ASR requires a staged canonical audio file.',
          httpStatus: 422,
        });
      }
      const res = await this.neuralEngine.transcribe({
        modelId: request.modelId,
        languageHint: request.language === 'en' ? 'en' : request.language === 'fa-en' ? 'fa-en' : 'fa',
        audioFilePath: artifact.tempFilePath,
        filename: `${request.modelId}.wav`,
        signal: request.abortSignal,
      });
      const rawText = res.rawText.trim();
      const normalizedText = normalizePersianTranscript(rawText, 'normalized');
      return {
        provenance: 'MODEL_INFERENCE',
        modelId: request.modelId,
        modelVersion: readiness.modelVersion,
        modelDigestSha256: readiness.modelDigestSha256 ?? SHAHAB_FA_LITE_MANIFEST.files[0].sha256Hex,
        backendEngine: 'sherpa-onnx-cpu',
        rawText,
        normalizedText,
        segments: res.segments.map((s) => ({
          startMs: Math.round(s.startSec * 1000),
          endMs: Math.round(s.endSec * 1000),
          text: s.text,
        })),
        processedSamples16k: artifact.totalSamples16k,
        timestampsAvailable: false,
        diarizationAvailable: false,
      };
    }

    throw new PublicInferenceExecutionError({
      code: 'PROVIDER_UNAVAILABLE',
      message: `No runtime backend configured for model "${request.modelId}".`,
      httpStatus: 503,
    });
  }
}
