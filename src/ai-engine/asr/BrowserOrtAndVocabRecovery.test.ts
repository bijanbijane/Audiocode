import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OrtWebBindingLike,
  WebWorkerOrtRuntimeProvider,
} from './WebWorkerOrtRuntimeProvider';
import {
  LocalModelLifecycleManager,
  InMemoryModelChunkStorage,
} from '../../lifecycle/LocalModelLifecycleManager';
import { UnifiedLocalAsrWorkflowService } from '../../workflow/UnifiedLocalAsrWorkflowService';
import type {
  AsrModelLoadDescriptor,
  AsrTranscriptionRequest,
  AvapardazTranscriptResult,
  LocalAsrRuntimeAdapter,
} from '../../asr-core/UnifiedLocalAsrRuntime';
import { sha256Bytes } from '../../utils/StreamingSha256';

test('WebWorkerOrtRuntimeProvider disables nested proxy workers and falls back from multi-threaded WASM to single-thread WASM', async () => {
  const attempts: { providers: readonly string[]; numThreads: number }[] = [];
  const mockOrtWeb: OrtWebBindingLike = {
    env: { wasm: { wasmPaths: '', simd: false, numThreads: 1, proxy: true } },
    Tensor: class {
      constructor(
        public type: 'float32' | 'int32' | 'int64',
        public data: Float32Array | Int32Array | BigInt64Array,
        public dims: readonly number[],
      ) {}
    },
    InferenceSession: {
      async create(_model, opts) {
        const currentThreads = mockOrtWeb.env.wasm.numThreads;
        attempts.push({
          providers: opts?.executionProviders ?? ['wasm'],
          numThreads: currentThreads,
        });
        if (currentThreads > 1) {
          throw new Error('PTHREAD_WORKER_SPAWN_FAILED');
        }
        return {
          async run() {
            return {};
          },
        };
      },
    },
  };

  const provider = new WebWorkerOrtRuntimeProvider('/ort', mockOrtWeb, true);
  assert.equal(mockOrtWeb.env.wasm.wasmPaths, '/ort/');
  assert.equal(mockOrtWeb.env.wasm.simd, true);
  assert.equal(mockOrtWeb.env.wasm.proxy, false);

  await provider.createSession(new Uint8Array([1, 2, 3, 4]), ['wasm']);

  if (provider.configuredNumThreads > 1) {
    assert.equal(attempts.length, 2);
    assert.equal(attempts[0].numThreads > 1, true);
    assert.equal(attempts[1].numThreads, 1);
  } else {
    assert.equal(attempts.length, 1);
    assert.equal(attempts[0].numThreads, 1);
  }
});

test('LocalModelLifecycleManager persists tokens.txt alongside verified OPFS chunks and UnifiedLocalAsrWorkflowService recovers empty localStorage vocab', async () => {
  const storage = new InMemoryModelChunkStorage();
  const manager = new LocalModelLifecycleManager(storage);
  await manager.initialize();

  const onnxBytes = new Uint8Array(2048);
  for (let i = 0; i < onnxBytes.length; i++) onnxBytes[i] = (i * 17) & 0xff;
  const onnxSha = sha256Bytes(onnxBytes);

  const installRes = await manager.installOrUpdateFromStream({
    manifest: {
      modelId: 'unit-test-persian-ctc',
      modelVersion: '1.0.0',
      architecture: 'FASTCONFORMER_CTC',
      fileName: 'model.int8.onnx',
      expectedByteLength: onnxBytes.byteLength,
      expectedSha256Hex: onnxSha,
    },
    license: 'Apache-2.0',
    sourceOrigin: 'unit-test',
    stream: {
      supportsRangeResume: false,
      async fetchRange(start, end) {
        return onnxBytes.subarray(start, end);
      },
    },
    chunkSizeBytes: 1024,
  });
  assert.equal(installRes.ok, true);

  const savedTokensOk = await manager.saveActiveModelTokensTxt('<unk> 0\n▁سلام 1\n<blk> 2\n');
  assert.equal(savedTokensOk, true);

  // Chunk integrity must still verify cleanly when tokens.txt is stored in the model directory
  const verifyRes = await manager.verifyInstalledActiveModelOffline();
  assert.equal(verifyRes.ok, true);
  assert.equal(verifyRes.state, 'MODEL_AVAILABLE');

  let loadedVocab: readonly string[] | undefined;
  const mockBrowserAdapter: LocalAsrRuntimeAdapter = {
    runtimeTarget: 'BROWSER_WASM_CPU',
    runtimeName: 'mock-browser',
    async probeCapabilities() {
      return {
        runtimeTarget: 'BROWSER_WASM_CPU',
        runtimeName: 'mock-browser',
        runtimeVersion: '1.0',
        available: true,
        offlineCapable: true,
        wasmAvailable: true,
        simdAvailable: true,
        sharedArrayBufferAvailable: false,
        opfsAvailable: true,
        webGpuAvailable: false,
        maxThreads: 1,
        memoryBudgetBytes: 512 * 1024 * 1024,
        maxSupportedOnnxOpset: 21,
        supportedArchitectures: ['FASTCONFORMER_CTC'],
        notes: [],
      };
    },
    async initializeRuntime() {},
    async validateModel() {
      return {
        valid: true,
        modelId: 'unit-test-persian-ctc',
        modelVersion: '1.0.0',
        integrityVerified: true,
        compatibility: null,
        errors: [],
      };
    },
    async loadModel(descriptor: AsrModelLoadDescriptor) {
      loadedVocab = descriptor.ctcVocabulary;
    },
    async transcribe(request: AsrTranscriptionRequest): Promise<AvapardazTranscriptResult> {
      return {
        contractVersion: '2.0.0',
        jobId: request.jobId,
        runtimeTarget: 'BROWSER_WASM_CPU',
        runtimeName: 'mock-browser',
        executionProvider: 'wasm',
        modelId: 'unit-test-persian-ctc',
        modelVersion: '1.0.0',
        modelSha256Hex: onnxSha,
        architecture: 'FASTCONFORMER_CTC',
        normalizationVersion: '1.2.0-avp-fa',
        offlineVerified: true,
        sampleRateHz: 16000,
        durationSec: 1.0,
        processingTimeMs: 5,
        realTimeFactor: 0.005,
        dominantLanguage: 'fa',
        rawText: 'سلام',
        normalizedText: 'سلام',
        timestampGranularity: 'WORD',
        segments: [
          {
            id: 's1',
            index: 0,
            startSec: 0.1,
            endSec: 0.5,
            startSample16k: 1600,
            endSample16k: 8000,
            rawText: 'سلام',
            normalizedText: 'سلام',
            language: 'fa',
            confidence: 0.95,
            timestampGranularity: 'WORD',
            words: [
              {
                word: 'سلام',
                normalizedWord: 'سلام',
                startSec: 0.1,
                endSec: 0.5,
                startSample16k: 1600,
                endSample16k: 8000,
                confidence: 0.95,
              },
            ],
          },
        ],
        peakMemoryBytes: 1024,
      };
    },
    async cancel() {},
    async getHealth() {
      return {
        runtimeTarget: 'BROWSER_WASM_CPU',
        runtimeReady: true,
        modelLoaded: true,
        inferenceVerified: true,
        activeModelId: 'unit-test-persian-ctc',
        activeModelVersion: '1.0.0',
        activeJobId: null,
        lastErrorCode: null,
        timestampMs: Date.now(),
      };
    },
    getResourceUsage() {
      return {
        runtimeTarget: 'BROWSER_WASM_CPU',
        accountedMemoryBytes: 0,
        memoryHardLimitBytes: 512 * 1024 * 1024,
        activeWorkerCount: 1,
        activeJobCount: 0,
      };
    },
    async dispose() {},
  };

  const mockUnavailableNative: LocalAsrRuntimeAdapter = {
    ...mockBrowserAdapter,
    runtimeTarget: 'NATIVE_COMPANION_CPU',
    async probeCapabilities() {
      const base = await mockBrowserAdapter.probeCapabilities();
      return { ...base, runtimeTarget: 'NATIVE_COMPANION_CPU', available: false };
    },
  };

  const workflow = new UnifiedLocalAsrWorkflowService({
    browserAdapter: mockBrowserAdapter,
    nativeCompanionAdapter: mockUnavailableNative,
    modelManager: manager,
  });

  const outcome = await workflow.runTranscription({
    jobId: 'job_vocab_recovery',
    projectId: 'proj_1',
    trackId: 'trk_1',
    speakerName: 'گوینده ۱',
    sourceAssetId: 'ast_1',
    sourceAssetSha256: 'a'.repeat(64),
    fileName: 'test.wav',
    sampleRate: 16000,
    totalSamples: 16000,
    readSourceRange: async (_s, count) => new Float32Array(count),
    preference: 'BROWSER_ONLY',
  });

  assert.equal(outcome.ok, true);
  assert.deepEqual(loadedVocab, ['<unk>', '▁سلام', '<blk>']);
  assert.equal(outcome.tokens.length, 1);
  assert.equal(outcome.tokens[0].normalizedText, 'سلام');
});
