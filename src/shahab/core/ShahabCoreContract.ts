export const SHAHAB_CORE_CONTRACT_VERSION = '1.0.0' as const;

export type ShahabCoreExecutionProvider =
  | 'wasm_single_thread'
  | 'wasm_simd'
  | 'native_sherpa_cpp';

export interface ShahabCoreCapabilities {
  readonly contractVersion: typeof SHAHAB_CORE_CONTRACT_VERSION;
  readonly executionProvider: ShahabCoreExecutionProvider;
  readonly nativeCppAvailable: boolean;
  readonly statefulStreamingSupported: boolean;
  readonly maxThreads: number;
  readonly offlineCapable: boolean;
}

export interface ShahabCoreEncoderResult {
  readonly data: Float32Array;
  readonly numFrames: number;
  readonly dim: number;
  readonly frameStrideSec: number;
}

export interface ShahabCoreInferenceBackend {
  readonly executionProvider: ShahabCoreExecutionProvider;
  readonly modelId: string;
  readonly modelVersion: string;
  getCapabilities(): ShahabCoreCapabilities;
  initialize(): Promise<void>;
  getVocab(): readonly string[];
  runEncoder(
    features: Float32Array,
    numFrames: number,
    featureDim?: number,
  ): Promise<ShahabCoreEncoderResult>;
  runDecoderBatch(contexts: ReadonlyArray<readonly [number, number]>): Promise<Float32Array[]>;
  runJoinerBatch(
    encoderFrame: Float32Array,
    decoderVectors: readonly Float32Array[],
    dim: number,
  ): Promise<Float32Array[]>;
  dispose(): Promise<void>;
}
