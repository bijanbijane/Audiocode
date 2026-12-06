import assert from 'node:assert/strict';
import test from 'node:test';
import { NativeCompanionAsrRuntimeAdapter } from '../asr-core/NativeCompanionAsrRuntimeAdapter';
import type { NativeCompanionTransport } from '../asr-core/NativeCompanionTransport';
import type { AsrModelLoadDescriptor } from '../asr-core/UnifiedLocalAsrRuntime';
import { UnifiedLocalAsrWorkflowService } from './UnifiedLocalAsrWorkflowService';

function createNativeWorkflowFixture() {
  const requestedModelIds: Array<string | undefined> = [];
  const companionClient: NativeCompanionTransport = {
    async getHealth() {
      return {
        serviceVersion: 'test',
        runtime: {
          available: true,
          installedModels: [
            {
              modelId: 'Reza2kn/Shenava-Rizeh',
              integrityVerified: true,
            },
          ],
        },
      };
    },
    async transcribePcm() {
      throw new Error('The streaming transport path should be used.');
    },
    async transcribeAudioSource(request) {
      requestedModelIds.push(request.modelId);
      return {
        modelId: request.modelId ?? 'native-default-model',
        architecture: 'nemo-ctc',
        quantization: 'INT8',
        durationSec: 1,
        processingTimeMs: 10,
        realTimeFactor: 0.01,
        rawText: '',
        timestampGranularity: 'SEGMENT',
        segments: [],
      };
    },
  };
  return {
    requestedModelIds,
    service: new UnifiedLocalAsrWorkflowService({
      nativeCompanionAdapter: new NativeCompanionAsrRuntimeAdapter({ companionClient }),
    }),
  };
}

function createNativeRunRequest(explicitModelDescriptor?: AsrModelLoadDescriptor) {
  return {
    jobId: 'native-default-model-job',
    projectId: 'project-1',
    trackId: 'track-1',
    speakerName: 'گوینده ۱',
    sourceAssetId: 'asset-1',
    sourceAssetSha256: 'a'.repeat(64),
    fileName: 'sample.wav',
    sampleRate: 16_000,
    totalSamples: 16_000,
    readSourceRange: async (_start: number, count: number) => new Float32Array(count),
    preference: 'NATIVE_COMPANION_ONLY',
    ...(explicitModelDescriptor ? { explicitModelDescriptor } : {}),
  } as const;
}

test('native-only transcription lets Companion select its installed model when no descriptor is supplied', async () => {
  const { requestedModelIds, service } = createNativeWorkflowFixture();
  const outcome = await service.runTranscription(createNativeRunRequest());

  assert.equal(outcome.ok, true, outcome.errorMessageEn);
  assert.equal(outcome.runtimeTarget, 'NATIVE_COMPANION_CPU');
  assert.deepEqual(requestedModelIds, [undefined]);
  assert.equal(outcome.result?.modelId, 'native-default-model');
});

test('native-only transcription rejects an invalid descriptor before reaching the Companion transport', async () => {
  const { requestedModelIds, service } = createNativeWorkflowFixture();
  const invalidDescriptor: AsrModelLoadDescriptor = {
    modelId: 'invalid-model',
    modelVersion: '1.0.0',
    architecture: 'FASTCONFORMER_CTC',
    verifiedSha256Hex: 'not-a-sha256',
  };

  const outcome = await service.runTranscription(createNativeRunRequest(invalidDescriptor));

  assert.equal(outcome.ok, false);
  assert.equal(outcome.errorCode, 'MODEL_INCOMPATIBLE');
  assert.deepEqual(requestedModelIds, []);
});

test('native-only transcription propagates a valid model descriptor to Companion and canonical result', async () => {
  const { requestedModelIds, service } = createNativeWorkflowFixture();
  const descriptor: AsrModelLoadDescriptor = {
    modelId: 'native-selected-model',
    modelVersion: '2.1.0',
    architecture: 'FASTCONFORMER_CTC',
    verifiedSha256Hex: 'a'.repeat(64),
  };

  const outcome = await service.runTranscription(createNativeRunRequest(descriptor));

  assert.equal(outcome.ok, true, outcome.errorMessageEn);
  assert.deepEqual(requestedModelIds, ['native-selected-model']);
  assert.equal(outcome.result?.modelId, descriptor.modelId);
  assert.equal(outcome.result?.modelVersion, descriptor.modelVersion);
  assert.equal(outcome.result?.modelSha256Hex, descriptor.verifiedSha256Hex);
});
