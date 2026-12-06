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
