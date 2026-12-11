/**
 * Browser/Cloudflare stub for LocalSherpaNeuralEngine.
 *
 * The real module pulls Node child_process (via canonical ingestion / async child
 * helpers) and Node fs/os. Evaluating it in the Vite client whitescreens the SPA.
 * Alias via vite.config.ts (same pattern as SafeModelSupplyChain.browser).
 *
 * Companion HTTP path still needs materializeLocalNeuralTranscriptionContractFields —
 * that helper stays functional; only the native engine class refuses browser execution.
 */

import { aggregateTimestampGranularity } from './AsrTimestampGranularity';
import {
  buildAsrExecutionManifest,
  type AsrExecutionManifestV1,
} from './AsrExecutionManifest';
import type {
  CanonicalSegmentView,
  RawChunkSegmentView,
} from './CanonicalSegmentAssembly';
import type {
  DetectedLanguageTag,
  NormalizationProfileId,
  TimestampGranularity,
} from './CoreAsrContracts';
import {
  ALLOWED_MODEL_DOWNLOAD_HOSTS,
  downloadFileWithRedirects,
  extractTarBz2Safe,
} from './SafeModelSupplyChain';

export { ALLOWED_MODEL_DOWNLOAD_HOSTS, downloadFileWithRedirects, extractTarBz2Safe };

export type LocalNeuralProfileId =
  | 'AVP_MODEL_LITE'
  | 'AVP_MODEL_BALANCED'
  | 'AVP_MODEL_QUALITY'
  | 'EXPERIMENTAL_QWEN3_ASR';

export type LocalNeuralArchitecture = 'nemo-ctc' | 'whisper' | 'qwen3-asr';

export interface InstalledLocalNeuralModel {
  readonly modelId: string;
  readonly profileId: LocalNeuralProfileId;
  readonly displayName: string;
  readonly architecture: LocalNeuralArchitecture;
  readonly quantization: 'INT8' | 'FP32';
  readonly licenseSpdx: string;
  readonly supportedLanguages: readonly ('fa' | 'en' | 'fa-en' | 'auto')[];
  readonly supportsNativeWordTimestamps: boolean;
  readonly rootDir: string;
  readonly diskSizeBytes: number;
  readonly requiredFiles: readonly string[];
  readonly integrityVerified: boolean;
  readonly extraCliArgs: readonly string[];
}

export interface LocalNeuralRuntimeStatus {
  readonly runtimeName: 'sherpa-onnx-cpu';
  readonly binaryPath: string | null;
  readonly libDir: string | null;
  readonly available: boolean;
  readonly offlineOnlyEnforced: true;
  readonly cpuThreads: number;
  readonly activeModelId: string | null;
  readonly installedModels: readonly InstalledLocalNeuralModel[];
  readonly processRssMb: number;
}

export interface LocalNeuralWordTiming {
  readonly word: string;
  readonly startSec: number;
  readonly endSec: number;
}

export interface LocalNeuralSegment {
  readonly id: string;
  readonly index: number;
  readonly startSec: number;
  readonly endSec: number;
  readonly text: string;
  readonly normalizedByProfile: Readonly<Record<NormalizationProfileId, string>>;
  readonly language: DetectedLanguageTag;
  readonly timestampGranularity: TimestampGranularity;
  readonly words: readonly LocalNeuralWordTiming[];
}

export interface LocalNeuralTranscriptionRequest {
  readonly modelId?: string;
  readonly languageHint?: 'fa' | 'en' | 'fa-en' | 'auto';
  readonly audioBytes?: Buffer;
  readonly audioFilePath?: string;
  readonly filename?: string;
  readonly maxChunkDurationSec?: number;
  readonly overlapSec?: number;
  readonly numThreads?: number;
  readonly signal?: AbortSignal;
  readonly canonicalStagingDir?: string;
  readonly memoryTracker?: unknown;
  readonly onIngestionLifecycleState?: (state: unknown) => void;
  readonly onProgress?: (progress: {
    readonly percent: number;
    readonly currentChunk: number;
    readonly totalChunks: number;
    readonly elapsedMs: number;
    readonly partialText: string;
  }) => void;
}

export interface LocalNeuralTranscriptionResult {
  readonly modelId: string;
  readonly architecture: LocalNeuralArchitecture;
  readonly quantization: 'INT8' | 'FP32';
  readonly offlineVerified: true;
  readonly durationSec: number;
  readonly processingTimeMs: number;
  readonly realTimeFactor: number;
  readonly dominantLanguage: DetectedLanguageTag;
  readonly rawText: string;
  readonly normalizedByProfile: Readonly<Record<NormalizationProfileId, string>>;
  readonly timestampGranularity: TimestampGranularity;
  readonly wordTimingCoverage: number;
  readonly segments: readonly LocalNeuralSegment[];
  readonly rawChunkSegments: readonly RawChunkSegmentView[];
  readonly canonicalSegments: readonly CanonicalSegmentView[];
  readonly sampleRateHz: number;
  readonly channelCount: number;
  readonly audioSha256: string;
  readonly ingestionMemory?: unknown;
  readonly executionManifest: AsrExecutionManifestV1;
}

export function materializeLocalNeuralTranscriptionContractFields(
  segments: readonly LocalNeuralSegment[],
  params: { readonly audioSha256: string; readonly modelId: string },
): Pick<
  LocalNeuralTranscriptionResult,
  'wordTimingCoverage' | 'rawChunkSegments' | 'canonicalSegments' | 'executionManifest'
> {
  const timingAgg = aggregateTimestampGranularity(segments);
  return {
    wordTimingCoverage: timingAgg.wordTimingCoverage,
    rawChunkSegments: segments.map((s) => ({
      id: s.id,
      index: s.index,
      startSec: s.startSec,
      endSec: s.endSec,
      text: s.text,
      role: 'raw_chunk' as const,
    })),
    canonicalSegments: segments.map((s) => ({
      id: s.id,
      index: s.index,
      startSec: s.startSec,
      endSec: s.endSec,
      text: s.text,
      role: 'canonical' as const,
      seamTrimmedPrefixWords: 0,
    })),
    executionManifest: buildAsrExecutionManifest({
      audioSha256: params.audioSha256,
      modelId: params.modelId,
    }),
  };
}

export interface SherpaJsonOutput {
  lang?: string;
  text?: string;
  timestamps?: number[];
  durations?: number[];
  tokens?: string[];
  ysLogProbs?: number[];
}

function unsupported(operation: string): never {
  throw new Error(
    `BROWSER_RUNTIME_UNSUPPORTED: ${operation} is Node/companion-only and is unavailable in the browser Cloudflare build.`,
  );
}

export const SHENAVA_RIZEH_RUNTIME_RELEASE = Object.freeze({
  browserStub: true,
});

export const KNOWN_MODEL_ARTIFACT_PROVENANCE: Readonly<Record<string, never>> = Object.freeze({});

export function verifyModelFilesIntegrity(_files: readonly string[]): boolean {
  return false;
}

export function verifyShahabKoochikModelFiles(_modelDirectory: string): boolean {
  return false;
}

export function isSherpaRuntimeLibraryName(_fileName: string, _platform?: string): boolean {
  return false;
}

export function sherpaLibraryPathEnvironmentVariable(
  _platform?: string,
): 'DYLD_LIBRARY_PATH' | 'LD_LIBRARY_PATH' | 'PATH' {
  return unsupported('sherpaLibraryPathEnvironmentVariable');
}

export function buildWordTimingsFromTokens(..._args: unknown[]): never {
  return unsupported('buildWordTimingsFromTokens');
}

export interface EnsuredShenavaModelArtifacts {
  readonly modelDir: string;
}

/** Native CPU Sherpa engine — unavailable in browser; Companion HTTP path uses transport only. */
export class LocalSherpaNeuralEngine {
  constructor(_options?: unknown) {
    unsupported('new LocalSherpaNeuralEngine');
  }

  getStatus(): LocalNeuralRuntimeStatus {
    return unsupported('LocalSherpaNeuralEngine.getStatus');
  }

  async transcribe(_request: LocalNeuralTranscriptionRequest): Promise<LocalNeuralTranscriptionResult> {
    return unsupported('LocalSherpaNeuralEngine.transcribe');
  }
}
