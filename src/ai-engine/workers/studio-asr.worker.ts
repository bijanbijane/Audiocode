/// <reference lib="webworker" />

import {
  AsrArchitectureKind,
  UnifiedOnnxPersianAsrEngine,
  WhisperSpecialTokens,
} from '../asr/UnifiedOnnxPersianAsrEngine';
import {
  OpfsRootDirectoryLike,
  WebWorkerOrtRuntimeProvider,
} from '../asr/WebWorkerOrtRuntimeProvider';
import { ChunkedModelManifest } from '../../platform/ChunkedModelDelivery';
import {
  getSharedMemoryBudgetManager,
  MemoryBudgetManager,
  MemoryReservation,
} from '../../runtime/memory/MemoryBudgetManager';
import type { RawWordPrediction } from '../PersianChunkedAsrWorker';
import {
  serializeCtcEvidenceForWire,
  type CtcEvidenceWirePayload,
} from '../../hamta/AsrToHamtaEvidenceHandoff';

export type StudioAsrWorkerCommand =
  | 'INITIALIZE_MODEL'
  | 'DETECT_VAD'
  | 'TRANSCRIBE_WINDOW'
  | 'UNLOAD_MODEL'
  | 'CANCEL_JOB'
  | 'DISPOSE';

export interface StudioAsrInitializePayload {
  readonly modelId: string;
  readonly modelVersion: string;
  readonly architecture: AsrArchitectureKind;
  readonly expectedSha256Hex: string;
  readonly executionProviders: readonly ('webgpu' | 'wasm')[];
  readonly chunkedManifest: ChunkedModelManifest;
  readonly decoderChunkedManifest?: ChunkedModelManifest;
  /** Optional direct model bytes (still strictly SHA-256 verified against expectedSha256Hex) */
  readonly directEncoderBytes?: Uint8Array;
  readonly directDecoderBytes?: Uint8Array;
  readonly ctcVocabulary?: readonly string[];
  readonly whisperIdToBpeTokenEntries?: readonly [number, string][];
  readonly whisperSpecialTokens?: WhisperSpecialTokens;
  readonly wasmAssetsBasePath?: string;
}

export interface StudioAsrWorkerRequestMessage {
  readonly requestId: string;
  readonly jobId: string;
  readonly command: StudioAsrWorkerCommand;
  readonly initPayload?: StudioAsrInitializePayload;
  readonly pcm16kBuffer?: ArrayBuffer;
  readonly pcm16kLength?: number;
}

export interface StudioAsrWorkerSuccessResponse {
  readonly requestId: string;
  readonly jobId: string;
  readonly ok: true;
  readonly command: StudioAsrWorkerCommand;
  readonly modelReadiness?: {
    readonly modelId: string;
    readonly modelVersion: string;
    readonly modelSha256: string;
    readonly architecture: AsrArchitectureKind;
    readonly ready: boolean;
  };
  readonly vad?: { readonly hasSpeech: boolean; readonly speechRatio: number };
  readonly words?: readonly RawWordPrediction[];
  /** AC-02-003/004: verified FastConformer CTC frames for Studio→HAMTA handoff. */
  readonly ctcEvidenceWire?: CtcEvidenceWirePayload;
}

export interface StudioAsrWorkerErrorResponse {
  readonly requestId: string;
  readonly jobId: string;
  readonly ok: false;
  readonly command: StudioAsrWorkerCommand;
  readonly errorCode: string;
  readonly message: string;
}

export type StudioAsrWorkerResponseMessage =
  | StudioAsrWorkerSuccessResponse
  | StudioAsrWorkerErrorResponse;

const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

export class StudioAsrWorkerRuntimeHost {
  private engine: UnifiedOnnxPersianAsrEngine | null = null;
  private activeModelSha256: string | null = null;
  private activeReservations: MemoryReservation[] = [];
  private activeJobAborts = new Map<string, AbortController>();
  private disposed = false;

  constructor(
    private readonly options?: {
      readonly budgetManager?: MemoryBudgetManager;
      readonly ortProviderFactory?: (wasmAssetsBasePath?: string) => WebWorkerOrtRuntimeProvider;
      readonly opfsRootOverride?: OpfsRootDirectoryLike;
    },
  ) {}

  private releaseModelReservations(): void {
    const budget = this.options?.budgetManager ?? getSharedMemoryBudgetManager();
    for (const res of this.activeReservations) {
      budget.release(res);
    }
    this.activeReservations = [];
  }

  public async handleMessage(
    msg: StudioAsrWorkerRequestMessage,
  ): Promise<StudioAsrWorkerResponseMessage> {
    if (
      !msg ||
      typeof msg !== 'object' ||
      typeof msg.requestId !== 'string' ||
      msg.requestId.trim().length === 0 ||
      msg.requestId.length > 128 ||
      typeof msg.jobId !== 'string' ||
      msg.jobId.trim().length === 0 ||
      msg.jobId.length > 128 ||
      typeof msg.command !== 'string'
    ) {
      return {
        requestId: typeof msg?.requestId === 'string' ? msg.requestId : 'invalid',
        jobId: typeof msg?.jobId === 'string' ? msg.jobId : 'invalid',
        ok: false,
        command: (typeof msg?.command === 'string' ? msg.command : 'DISPOSE') as StudioAsrWorkerCommand,
        errorCode: 'INVALID_PROCESSING_REQUEST',
        message: 'Worker message failed strict schema validation (requestId, jobId, command required).',
      };
    }

    if (this.disposed && msg.command !== 'DISPOSE') {
      return {
        requestId: msg.requestId,
        jobId: msg.jobId,
        ok: false,
        command: msg.command,
        errorCode: 'LOCAL_RUNTIME_UNAVAILABLE',
        message: 'Studio ASR worker has been disposed.',
      };
    }

    try {
      switch (msg.command) {
        case 'INITIALIZE_MODEL':
          return await this.handleInitialize(msg);
        case 'DETECT_VAD':
          return await this.handleDetectVad(msg);
        case 'TRANSCRIBE_WINDOW':
          return await this.handleTranscribeWindow(msg);
        case 'UNLOAD_MODEL':
          return await this.handleUnload(msg);
        case 'CANCEL_JOB':
          return this.handleCancelJob(msg);
        case 'DISPOSE':
          return await this.handleDispose(msg);
        default:
          return {
            requestId: msg.requestId,
            jobId: msg.jobId,
            ok: false,
            command: msg.command,
            errorCode: 'INVALID_PROCESSING_REQUEST',
            message: `Unknown worker command: ${String(msg.command)}`,
          };
      }
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : String(err);
      const errorCode = this.classifyWorkerError(rawMessage, err);
      return {
        requestId: msg.requestId,
        jobId: msg.jobId,
        ok: false,
        command: msg.command,
        errorCode,
        message: rawMessage,
      };
    }
  }

  private classifyWorkerError(rawMessage: string, err: unknown): string {
    if (err && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'string') {
      const code = (err as { code: string }).code;
      if (
        code === 'MODEL_INTEGRITY_FAILURE' ||
        code === 'MODEL_MANIFEST_INVALID' ||
        code === 'MODEL_REGISTRY_CORRUPTED'
      ) {
        return 'LOCAL_MODEL_INTEGRITY_FAILURE';
      }
      if (code === 'MODEL_STORAGE_UNAVAILABLE') {
        return 'STORAGE_UNAVAILABLE';
      }
      // WASM-F005: preserve specific delivery/runtime codes when already structured.
      if (
        code === 'WASM_FETCH_FAILED' ||
        code === 'WASM_HTTP_ERROR' ||
        code === 'WASM_UNEXPECTED_CONTENT_TYPE' ||
        code === 'WASM_INVALID_MAGIC_BYTES' ||
        code === 'WASM_DECOMPRESSION_FAILED' ||
        code === 'WASM_INTEGRITY_FAILED' ||
        code === 'WASM_COMPILE_FAILED' ||
        code === 'WASM_RUNTIME_VERSION_MISMATCH' ||
        code === 'WASM_INITIALIZATION_FAILED' ||
        code === 'STORAGE_PERSISTENCE_NOT_GRANTED' ||
        code === 'STORAGE_QUOTA_EXCEEDED' ||
        code === 'STORAGE_UNAVAILABLE'
      ) {
        return code;
      }
    }
    if (/ABORTED|CANCELLED/i.test(rawMessage)) return 'PROCESSING_CANCELLED';
    if (/INTEGRITY|SHA-256|HASH_MISMATCH|CORRUPTED|MANIFEST/i.test(rawMessage)) {
      return 'LOCAL_MODEL_INTEGRITY_FAILURE';
    }
    if (/ARCHITECTURE_UNSUPPORTED|UNSUPPORTED_ARCHITECTURE|VOCAB|DECODER_MISSING/i.test(rawMessage)) {
      return 'LOCAL_MODEL_ARCHITECTURE_UNSUPPORTED';
    }
    if (/NOT_LOADED|NOT_READY/i.test(rawMessage)) {
      return 'LOCAL_MODEL_NOT_READY';
    }
    if (/MEMORY_BUDGET|QUOTA|OUT_OF_MEMORY/i.test(rawMessage)) {
      return 'PROCESSING_RESOURCE_LIMIT_EXCEEDED';
    }
    // WASM-F005: do not collapse all WASM failures into a single backend-unavailable code.
    if (/CompileError|doesn't start with ['"]?\\0asm|module doesn't start with/i.test(rawMessage)) {
      return 'WASM_COMPILE_FAILED';
    }
    if (/1f\s*8b|GZIP magic|Invalid WASM magic|WASM_INVALID_MAGIC/i.test(rawMessage)) {
      return 'WASM_INVALID_MAGIC_BYTES';
    }
    if (/decompression failed|nested GZIP|WASM_DECOMPRESSION/i.test(rawMessage)) {
      return 'WASM_DECOMPRESSION_FAILED';
    }
    if (/ORT_HASH_MISMATCH|WASM_INTEGRITY|integrity mismatch/i.test(rawMessage)) {
      return 'WASM_INTEGRITY_FAILED';
    }
    if (/Failed to fetch|WASM_FETCH|NetworkError|Load failed/i.test(rawMessage)) {
      return 'WASM_FETCH_FAILED';
    }
    if (/InferenceSession|wasm backend|no available backend|WASM_INITIALIZATION/i.test(rawMessage)) {
      return 'WASM_INITIALIZATION_FAILED';
    }
    if (/onnxruntime-web|Cannot find module/i.test(rawMessage)) {
      return 'WASM_RUNTIME_VERSION_MISMATCH';
    }
    if (/RUNTIME_UNAVAILABLE/i.test(rawMessage)) {
      return 'BACKEND_UNAVAILABLE';
    }
    return 'PROCESSING_FAILED';
  }

  private async handleInitialize(
    msg: StudioAsrWorkerRequestMessage,
  ): Promise<StudioAsrWorkerResponseMessage> {
    const payload = msg.initPayload;
    if (!payload) {
      return {
        requestId: msg.requestId,
        jobId: msg.jobId,
        ok: false,
        command: 'INITIALIZE_MODEL',
        errorCode: 'INVALID_PROCESSING_REQUEST',
        message: 'INITIALIZE_MODEL requires initPayload.',
      };
    }

    if (
      payload.architecture !== 'FASTCONFORMER_CTC' &&
      payload.architecture !== 'WHISPER_SEQ2SEQ'
    ) {
      return {
        requestId: msg.requestId,
        jobId: msg.jobId,
        ok: false,
        command: 'INITIALIZE_MODEL',
        errorCode: 'LOCAL_MODEL_ARCHITECTURE_UNSUPPORTED',
        message: `Unsupported ONNX ASR architecture: ${String(payload.architecture)}`,
      };
    }

    const expectedSha = payload.expectedSha256Hex.trim().toLowerCase();
    if (!SHA256_HEX_RE.test(expectedSha)) {
      return {
        requestId: msg.requestId,
        jobId: msg.jobId,
        ok: false,
        command: 'INITIALIZE_MODEL',
        errorCode: 'LOCAL_MODEL_INTEGRITY_FAILURE',
        message: 'Model expectedSha256Hex must be a valid 64-hex SHA-256 digest.',
      };
    }

    if (
      payload.chunkedManifest.modelId !== payload.modelId ||
      payload.chunkedManifest.version !== payload.modelVersion
    ) {
      return {
        requestId: msg.requestId,
        jobId: msg.jobId,
        ok: false,
        command: 'INITIALIZE_MODEL',
        errorCode: 'LOCAL_MODEL_INTEGRITY_FAILURE',
        message: 'Chunked manifest modelId/version does not match requested model identity.',
      };
    }

    if (
      payload.architecture === 'FASTCONFORMER_CTC' &&
      (!Array.isArray(payload.ctcVocabulary) || payload.ctcVocabulary.length === 0)
    ) {
      return {
        requestId: msg.requestId,
        jobId: msg.jobId,
        ok: false,
        command: 'INITIALIZE_MODEL',
        errorCode: 'LOCAL_MODEL_ARCHITECTURE_UNSUPPORTED',
        message: 'FASTCONFORMER_CTC requires a non-empty ctcVocabulary configuration.',
      };
    }

    if (payload.architecture === 'WHISPER_SEQ2SEQ') {
      if (
        !payload.decoderChunkedManifest ||
        !Array.isArray(payload.whisperIdToBpeTokenEntries) ||
        payload.whisperIdToBpeTokenEntries.length === 0 ||
        !payload.whisperSpecialTokens
      ) {
        return {
          requestId: msg.requestId,
          jobId: msg.jobId,
          ok: false,
          command: 'INITIALIZE_MODEL',
          errorCode: 'LOCAL_MODEL_ARCHITECTURE_UNSUPPORTED',
          message:
            'WHISPER_SEQ2SEQ requires decoderChunkedManifest, whisperIdToBpeTokenEntries, and whisperSpecialTokens.',
        };
      }
    }

    // Unload any previously active model session & release memory reservations first
    await this.unloadCurrentModel();

    const abortCtrl = new AbortController();
    this.activeJobAborts.set(msg.jobId, abortCtrl);
    const budget = this.options?.budgetManager ?? getSharedMemoryBudgetManager();

    try {
      let encoderBytes: Uint8Array;
      if (payload.directEncoderBytes instanceof Uint8Array && payload.directEncoderBytes.byteLength > 0) {
        // Strictly SHA-256 verify direct bytes before passing to ONNX Runtime
        const digestBuf = await crypto.subtle.digest(
          'SHA-256',
          payload.directEncoderBytes.buffer.slice(
            payload.directEncoderBytes.byteOffset,
            payload.directEncoderBytes.byteOffset + payload.directEncoderBytes.byteLength,
          ) as ArrayBuffer,
        );
        const actualHex = Array.from(new Uint8Array(digestBuf))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
        if (actualHex !== expectedSha) {
          throw new Error(
            `MODEL_INTEGRITY_FAILURE: Direct encoder SHA-256 mismatch (expected ${expectedSha}, actual ${actualHex}).`,
          );
        }
        const reservation = budget.reserve({
          owner: `studio-asr-worker:direct:${payload.modelId}`,
          category: 'model-runtime',
          bytes: payload.directEncoderBytes.byteLength,
          priority: 'protected',
        });
        this.activeReservations.push(reservation);
        encoderBytes = payload.directEncoderBytes;
      } else {
        encoderBytes = await WebWorkerOrtRuntimeProvider.assembleModelBytesFromOpfsChunks(
          {
            ...payload.chunkedManifest,
            sha256Hex: expectedSha,
          },
          this.options?.opfsRootOverride,
          {
            memoryBudgetManager: budget,
            signal: abortCtrl.signal,
            onReservation: (reservation) => {
              this.activeReservations.push(reservation);
            },
          },
        );
      }

      let decoderBytes: Uint8Array | undefined;
      if (payload.architecture === 'WHISPER_SEQ2SEQ' && payload.decoderChunkedManifest) {
        if (payload.directDecoderBytes instanceof Uint8Array && payload.directDecoderBytes.byteLength > 0) {
          decoderBytes = payload.directDecoderBytes;
        } else {
          decoderBytes = await WebWorkerOrtRuntimeProvider.assembleModelBytesFromOpfsChunks(
            payload.decoderChunkedManifest,
            this.options?.opfsRootOverride,
            {
              memoryBudgetManager: budget,
              signal: abortCtrl.signal,
              onReservation: (reservation) => {
                this.activeReservations.push(reservation);
              },
            },
          );
        }
      }

      if (abortCtrl.signal.aborted) {
        throw new Error('ASR_INITIALIZE_ABORTED');
      }

      const ortProvider = this.options?.ortProviderFactory
        ? this.options.ortProviderFactory(payload.wasmAssetsBasePath)
        : new WebWorkerOrtRuntimeProvider(payload.wasmAssetsBasePath ?? '/ort/');

      const whisperMap = payload.whisperIdToBpeTokenEntries
        ? new Map<number, string>(payload.whisperIdToBpeTokenEntries)
        : undefined;

      const engine = new UnifiedOnnxPersianAsrEngine(ortProvider, payload.architecture, {
        modelId: payload.modelId,
        modelVersion: payload.modelVersion,
        ctcVocabulary: payload.ctcVocabulary,
        whisperIdToBpeToken: whisperMap,
        whisperSpecialTokens: payload.whisperSpecialTokens,
      });

      await engine.loadModels({
        encoderModelBytesOrPath: encoderBytes,
        decoderModelBytesOrPath: decoderBytes,
        executionProviders:
          payload.executionProviders.length > 0 ? [...payload.executionProviders] : ['wasm'],
      });

      if (!engine.isReady()) {
        await engine.unloadModels();
        throw new Error('LOCAL_MODEL_NOT_READY: ONNX session or decoder configuration incomplete.');
      }

      this.engine = engine;
      this.activeModelSha256 = expectedSha;

      return {
        requestId: msg.requestId,
        jobId: msg.jobId,
        ok: true,
        command: 'INITIALIZE_MODEL',
        modelReadiness: {
          modelId: engine.modelId,
          modelVersion: engine.modelVersion,
          modelSha256: expectedSha,
          architecture: engine.architecture,
          ready: true,
        },
      };
    } catch (err) {
      await this.unloadCurrentModel();
      throw err;
    } finally {
      this.activeJobAborts.delete(msg.jobId);
    }
  }

  private async handleDetectVad(
    msg: StudioAsrWorkerRequestMessage,
  ): Promise<StudioAsrWorkerResponseMessage> {
    if (!this.engine || !this.engine.isReady()) {
      return {
        requestId: msg.requestId,
        jobId: msg.jobId,
        ok: false,
        command: 'DETECT_VAD',
        errorCode: 'LOCAL_MODEL_NOT_READY',
        message: 'Local ONNX ASR engine is not initialized.',
      };
    }
    if (!msg.pcm16kBuffer) {
      return {
        requestId: msg.requestId,
        jobId: msg.jobId,
        ok: false,
        command: 'DETECT_VAD',
        errorCode: 'INVALID_PROCESSING_REQUEST',
        message: 'DETECT_VAD requires pcm16kBuffer.',
      };
    }
    // AC-13-015 — register VAD in activeJobAborts so cancel/dispose can stop it.
    const abortCtrl = new AbortController();
    this.activeJobAborts.set(msg.jobId, abortCtrl);
    try {
      if (abortCtrl.signal.aborted) {
        return {
          requestId: msg.requestId,
          jobId: msg.jobId,
          ok: false,
          command: 'DETECT_VAD',
          errorCode: 'PROCESSING_CANCELLED',
          message: 'VAD cancelled before start.',
        };
      }
      const sampleCount =
        typeof msg.pcm16kLength === 'number' && msg.pcm16kLength >= 0
          ? Math.min(msg.pcm16kLength, Math.floor(msg.pcm16kBuffer.byteLength / 4))
          : Math.floor(msg.pcm16kBuffer.byteLength / 4);
      const pcm = new Float32Array(msg.pcm16kBuffer, 0, sampleCount);
      if (abortCtrl.signal.aborted) {
        throw Object.assign(new Error('VAD cancelled'), { code: 'PROCESSING_CANCELLED' });
      }
      const vad = await this.engine.detectVoiceActivity(pcm);
      if (abortCtrl.signal.aborted) {
        return {
          requestId: msg.requestId,
          jobId: msg.jobId,
          ok: false,
          command: 'DETECT_VAD',
          errorCode: 'PROCESSING_CANCELLED',
          message: 'VAD cancelled.',
        };
      }
      return {
        requestId: msg.requestId,
        jobId: msg.jobId,
        ok: true,
        command: 'DETECT_VAD',
        vad,
      };
    } finally {
      this.activeJobAborts.delete(msg.jobId);
    }
  }

  private async handleTranscribeWindow(
    msg: StudioAsrWorkerRequestMessage,
  ): Promise<StudioAsrWorkerResponseMessage> {
    if (!this.engine || !this.engine.isReady()) {
      return {
        requestId: msg.requestId,
        jobId: msg.jobId,
        ok: false,
        command: 'TRANSCRIBE_WINDOW',
        errorCode: 'LOCAL_MODEL_NOT_READY',
        message: 'Local ONNX ASR engine is not initialized.',
      };
    }
    if (!msg.pcm16kBuffer || !(msg.pcm16kBuffer instanceof ArrayBuffer) || msg.pcm16kBuffer.byteLength > 32 * 1024 * 1024) {
      return {
        requestId: msg.requestId,
        jobId: msg.jobId,
        ok: false,
        command: 'TRANSCRIBE_WINDOW',
        errorCode: 'INVALID_PROCESSING_REQUEST',
        message: 'TRANSCRIBE_WINDOW requires a valid pcm16kBuffer (<= 32 MiB).',
      };
    }
    const abortCtrl = new AbortController();
    this.activeJobAborts.set(msg.jobId, abortCtrl);
    try {
      if (abortCtrl.signal.aborted) {
        return {
          requestId: msg.requestId,
          jobId: msg.jobId,
          ok: false,
          command: 'TRANSCRIBE_WINDOW',
          errorCode: 'PROCESSING_CANCELLED',
          message: 'Window inference cancelled before start.',
        };
      }
      const sampleCount =
        typeof msg.pcm16kLength === 'number' && Number.isFinite(msg.pcm16kLength) && msg.pcm16kLength >= 0
          ? Math.min(Math.floor(msg.pcm16kLength), Math.floor(msg.pcm16kBuffer.byteLength / 4))
          : Math.floor(msg.pcm16kBuffer.byteLength / 4);
      const pcm = new Float32Array(msg.pcm16kBuffer, 0, sampleCount);
      // AC-13-015 — AbortController is live in activeJobAborts; cancel aborts mid-flight host work.
      if (abortCtrl.signal.aborted) {
        throw Object.assign(new Error('Window inference cancelled'), { code: 'PROCESSING_CANCELLED' });
      }
      const words = await this.engine.transcribeWindow(pcm);
      if (abortCtrl.signal.aborted) {
        return {
          requestId: msg.requestId,
          jobId: msg.jobId,
          ok: false,
          command: 'TRANSCRIBE_WINDOW',
          errorCode: 'PROCESSING_CANCELLED',
          message: 'Window inference cancelled.',
        };
      }
      const evidence = this.engine.consumeLastCtcEvidence();
      const ctcEvidenceWire = evidence ? serializeCtcEvidenceForWire(evidence) ?? undefined : undefined;
      return {
        requestId: msg.requestId,
        jobId: msg.jobId,
        ok: true,
        command: 'TRANSCRIBE_WINDOW',
        words,
        ctcEvidenceWire,
      };
    } finally {
      this.activeJobAborts.delete(msg.jobId);
    }
  }

  private async unloadCurrentModel(): Promise<void> {
    if (this.engine) {
      try {
        await this.engine.unloadModels();
      } finally {
        this.engine = null;
        this.activeModelSha256 = null;
      }
    }
    this.releaseModelReservations();
  }

  private async handleUnload(
    msg: StudioAsrWorkerRequestMessage,
  ): Promise<StudioAsrWorkerResponseMessage> {
    await this.unloadCurrentModel();
    return {
      requestId: msg.requestId,
      jobId: msg.jobId,
      ok: true,
      command: 'UNLOAD_MODEL',
    };
  }

  private handleCancelJob(msg: StudioAsrWorkerRequestMessage): StudioAsrWorkerResponseMessage {
    const ctrl = this.activeJobAborts.get(msg.jobId);
    if (ctrl) {
      ctrl.abort();
      this.activeJobAborts.delete(msg.jobId);
    }
    return {
      requestId: msg.requestId,
      jobId: msg.jobId,
      ok: true,
      command: 'CANCEL_JOB',
    };
  }

  private async handleDispose(
    msg: StudioAsrWorkerRequestMessage,
  ): Promise<StudioAsrWorkerResponseMessage> {
    // AC-13-015 — abort active ops, drain until quiesced, then unload.
    this.disposed = true;
    for (const ctrl of this.activeJobAborts.values()) {
      ctrl.abort();
    }
    const drainStarted = Date.now();
    while (this.activeJobAborts.size > 0 && Date.now() - drainStarted < 5_000) {
      await new Promise((r) => setTimeout(r, 5));
    }
    this.activeJobAborts.clear();
    await this.unloadCurrentModel();
    return {
      requestId: msg.requestId,
      jobId: msg.jobId,
      ok: true,
      command: 'DISPOSE',
    };
  }

  public getActiveModelSha256(): string | null {
    return this.activeModelSha256;
  }
}

// Dedicated Web Worker bootstrap when executing inside a real browser Worker context
const workerGlobal = typeof self !== 'undefined' ? (self as unknown as DedicatedWorkerGlobalScope) : null;
if (workerGlobal && typeof workerGlobal.postMessage === 'function' && typeof (globalThis as { window?: unknown }).window === 'undefined') {
  const host = new StudioAsrWorkerRuntimeHost();
  workerGlobal.onmessage = (event: MessageEvent<StudioAsrWorkerRequestMessage>) => {
    const data = event.data;
    if (!data || typeof data.requestId !== 'string' || typeof data.command !== 'string') {
      return;
    }
    void host.handleMessage(data).then((response) => {
      workerGlobal.postMessage(response);
    });
  };
}
