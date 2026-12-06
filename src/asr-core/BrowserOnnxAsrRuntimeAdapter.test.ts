import test from 'node:test';
import assert from 'node:assert/strict';
import { AsrRuntimeError } from './UnifiedLocalAsrRuntime';
import { BrowserOnnxAsrRuntimeAdapter } from './BrowserOnnxAsrRuntimeAdapter';

test('rejects a missing model before initializing the browser runtime', async () => {
  let runtimeInitializationCalls = 0;
  let workerFactoryCalls = 0;

  const adapter = new BrowserOnnxAsrRuntimeAdapter({
    workerFactory: () => {
      workerFactoryCalls += 1;
      throw new Error('Worker must not be created without a model');
    },
  });
  const initializeRuntime = adapter.initializeRuntime.bind(adapter);
  adapter.initializeRuntime = async (signal?: AbortSignal) => {
    runtimeInitializationCalls += 1;
    await initializeRuntime(signal);
  };

  await assert.rejects(
    adapter.transcribe({
      jobId: 'missing-model-preflight',
      projectId: 'project-test',
      trackId: 'track-test',
      sourceAssetId: 'asset-test',
      sourceAssetSha256: '0'.repeat(64),
      fileName: 'test.wav',
      sampleRate: 16_000,
      totalSamples: 16_000,
      readSourceRange: async (_startSample, count) => new Float32Array(count),
    }),
    (error: unknown) => {
      assert.ok(error instanceof AsrRuntimeError);
      assert.equal(error.code, 'MODEL_NOT_INSTALLED');
      assert.equal(error.jobId, 'missing-model-preflight');
      return true;
    },
  );

  assert.equal(runtimeInitializationCalls, 0);
  assert.equal(workerFactoryCalls, 0);
});

test('updates modelManager markRuntimeReady(true/false) across loadModel, load error, and dispose', async () => {
  const readyStates: boolean[] = [];
  const stubModelManager = {
    getSnapshot: () => ({ initialized: true }),
    initialize: async () => {},
    getActiveRuntimeManifest: async () => null,
    markRuntimeReady: (ready: boolean) => {
      readyStates.push(ready);
      return {} as never;
    },
  };

  let shouldFailWorkerInit = false;
  const makeFakeWorker = () => {
    const w = {
      onmessage: null as ((ev: MessageEvent) => void) | null,
      onerror: null as ((ev: ErrorEvent) => void) | null,
      postMessage: (msg: { requestId: string; jobId: string; command: string }) => {
        setTimeout(() => {
          if (!w.onmessage) return;
          if (msg.command === 'INITIALIZE_MODEL') {
            if (shouldFailWorkerInit) {
              w.onmessage({
                data: {
                  requestId: msg.requestId,
                  jobId: msg.jobId,
                  command: msg.command,
                  ok: false,
                  errorCode: 'LOCAL_MODEL_INTEGRITY_FAILURE',
                  message: 'corrupted test artifact',
                },
              } as MessageEvent);
            } else {
              w.onmessage({
                data: {
                  requestId: msg.requestId,
                  jobId: msg.jobId,
                  command: msg.command,
                  ok: true,
                  modelReadiness: {
                    ready: true,
                    modelId: 'test-fastconformer',
                    modelVersion: '1.0.0',
                    modelSha256: 'a'.repeat(64),
                    architecture: 'FASTCONFORMER_CTC',
                  },
                },
              } as MessageEvent);
            }
          } else {
            w.onmessage({
              data: {
                requestId: msg.requestId,
                jobId: msg.jobId,
                command: msg.command,
                ok: true,
              },
            } as MessageEvent);
          }
        }, 0);
      },
      terminate: () => {},
    };
    return w;
  };

  const adapter = new BrowserOnnxAsrRuntimeAdapter({
    modelManager: stubModelManager as never,
    workerFactory: () => makeFakeWorker() as never,
    directModelBytesResolver: async () => new Uint8Array([1, 2, 3, 4]),
  });

  const descriptor = {
    modelId: 'test-fastconformer',
    modelVersion: '1.0.0',
    architecture: 'FASTCONFORMER_CTC' as const,
    verifiedSha256Hex: 'a'.repeat(64),
    ctcVocabulary: ['<blk>', 'س', 'ل', 'ا', 'م'],
  };

  await adapter.loadModel(descriptor);
  assert.deepEqual(readyStates, [true]);

  await adapter.dispose();
  assert.deepEqual(readyStates, [true, false]);

  shouldFailWorkerInit = true;
  const adapter2 = new BrowserOnnxAsrRuntimeAdapter({
    modelManager: stubModelManager as never,
    workerFactory: () => makeFakeWorker() as never,
    directModelBytesResolver: async () => new Uint8Array([1, 2, 3, 4]),
  });
  await assert.rejects(adapter2.loadModel(descriptor));
  assert.deepEqual(readyStates, [true, false, false]);
});
