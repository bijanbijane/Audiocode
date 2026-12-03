import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ShahabSdkError,
  createShahabSdkEngine,
  type ShahabSdkAudioChunk,
  type ShahabSdkTranscriptionRequest,
} from './ShahabSdk';

const MODEL_DIR = 'models/__shahab_project_scope_test_model__';

function isNotFound(error: unknown): boolean {
  return error instanceof ShahabSdkError && error.payload.code === 'JOB_NOT_FOUND';
}

test('SDK job lifecycle requires the owning project and denies missing or mismatched identities', async () => {
  const sdk = createShahabSdkEngine({ modelDir: MODEL_DIR });
  const request: ShahabSdkTranscriptionRequest = {
    apiVersion: '1.0.0',
    requestId: 'project-scope-request',
    idempotencyKey: 'project-scope-idempotency',
    audioSource: {
      sourceKind: 'IN_MEMORY_PCM_BUFFER',
      sourceId: 'project-scope-audio',
      sampleRateHz: 16000,
      channels: 1,
      sampleFormat: 'FLOAT32_PCM',
      endianness: 'LITTLE_ENDIAN',
      frameCount: 1600,
      timelineOriginSec: 0,
      timestampModel: 'ZERO_BASED_SOURCE_RELATIVE',
      endOfStream: true,
      ownershipPolicy: 'COPIED_ON_INGEST_IMMUTABLE',
      pcmFloat32: new Float32Array(1600),
    },
    executionMode: 'LOCAL',
    authorization: {
      tenantOrProjectId: 'project-owner',
      callerIdentity: 'test-host',
      explicitCloudConsent: false,
    },
  };
  const { jobId } = await sdk.submitTranscription(request);
  const missing = undefined as never;
  const forged = 'project-forged';
  const listener = () => undefined;

  try {
    assert.equal(sdk.getJobStatus(jobId, 'project-owner').projectId, 'project-owner');
    assert.throws(() => sdk.getJobStatus(jobId, missing), isNotFound);
    assert.throws(() => sdk.getJobStatus(jobId, forged), isNotFound);

    assert.throws(() => sdk.subscribeToJobEvents(jobId, listener, missing), isNotFound);
    assert.throws(() => sdk.subscribeToJobEvents(jobId, listener, forged), isNotFound);
    assert.doesNotThrow(() => sdk.subscribeToJobEvents(jobId, listener, 'project-owner'));

    await assert.rejects(sdk.cancelJob(jobId, missing), isNotFound);
    await assert.rejects(sdk.cancelJob(jobId, forged), isNotFound);
    await assert.rejects(sdk.waitForFinalResult(jobId, missing), isNotFound);
    await assert.rejects(sdk.waitForFinalResult(jobId, forged), isNotFound);

    assert.deepEqual(sdk.getJobEvents(jobId, missing), []);
    assert.deepEqual(sdk.getJobEvents(jobId, forged), []);
    assert.ok(sdk.getJobEvents(jobId, 'project-owner').length > 0);
    assert.equal(sdk.disposeJob(jobId, missing), false);
    assert.equal(sdk.disposeJob(jobId, forged), false);
    assert.equal(sdk.disposeJob(jobId, 'project-owner'), true);
  } finally {
    await sdk.dispose();
  }
});

test('SDK streaming lifecycle requires the session project identity for every operation', async () => {
  const sdk = createShahabSdkEngine({ modelDir: MODEL_DIR });
  const sessionId = 'scope-session';
  const streamingSessions = Reflect.get(sdk, 'streamingSessions') as Map<string, unknown>;
  streamingSessions.set(sessionId, {
    sessionId,
    requestId: 'scope-stream-request',
    projectId: 'project-owner',
    streamingMode: 'INCREMENTAL_WINDOWED_INFERENCE',
    session: {
      ingestChunk: () => {
        throw new Error('unowned request reached the session');
      },
      endOfStream: async () => {
        throw new Error('unowned request reached the session');
      },
      cancel: () => {
        throw new Error('unowned request reached the session');
      },
    },
    seenSequences: new Set<number>(),
    lastSequence: -1,
    disposed: false,
    cancelled: false,
    finalized: false,
    sequenceCounter: 0,
    listeners: new Set(),
    events: [],
  });
  const invalidChunk = (projectId: string): ShahabSdkAudioChunk => ({
    sessionId,
    projectId,
    sequenceNumber: 0,
    startSampleIndex: 0,
    sampleRateHz: 16000,
    channels: 1,
    pcmFloat32: new Float32Array(160),
    timestampSec: 0,
    ownershipPolicy: 'COPIED_ON_INGEST',
  });
  const missing = undefined as never;

  try {
    await assert.rejects(
      sdk.appendAudioChunk(invalidChunk(missing)),
      (error: unknown) => error instanceof ShahabSdkError && error.payload.code === 'SESSION_NOT_FOUND',
    );
    await assert.rejects(
      sdk.appendAudioChunk(invalidChunk('project-forged')),
      (error: unknown) => error instanceof ShahabSdkError && error.payload.code === 'SESSION_NOT_FOUND',
    );
    await assert.rejects(
      sdk.finalizeStreamingSession(sessionId, missing),
      (error: unknown) => error instanceof ShahabSdkError && error.payload.code === 'SESSION_NOT_FOUND',
    );
    await assert.rejects(
      sdk.finalizeStreamingSession(sessionId, 'project-forged'),
      (error: unknown) => error instanceof ShahabSdkError && error.payload.code === 'SESSION_NOT_FOUND',
    );
    assert.equal(sdk.cancelStreamingSession(sessionId, missing), false);
    assert.equal(sdk.cancelStreamingSession(sessionId, 'project-forged'), false);
    assert.equal(sdk.disposeStreamingSession(sessionId, missing), false);
    assert.equal(sdk.disposeStreamingSession(sessionId, 'project-forged'), false);
    assert.equal(sdk.disposeStreamingSession(sessionId, 'project-owner'), true);
  } finally {
    await sdk.dispose();
  }
});
