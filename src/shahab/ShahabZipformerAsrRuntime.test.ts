import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_SHAHAB_ZIPFORMER_MODEL_DIR,
  ShahabZipformerAsrRuntime,
  ShahabZipformerRuntimeError,
  projectBpeEmissionsToTimedWords,
} from './ShahabZipformerAsrRuntime';
import {
  SHAHABFrozenModelAdapter,
  type ShahabDecodedHypothesis,
} from './ShahabZipformerEngine';
import {
  encodeMonoFloat32To16kWavBytes,
  isValidShahabRuntimeStatusResponse,
  isValidShahabTranscribeResponse,
  mapShahabResponseToPersianWordTokens,
} from '../asr-core/ShahabLocalHttpClient';
import { SmartAudioEditPipeline } from '../workflow/SmartAudioEditPipeline';
import { createShahabSdkEngine } from './sdk/ShahabSdk';

function buildDecodedHypothesis(overrides: Partial<ShahabDecodedHypothesis> = {}): ShahabDecodedHypothesis {
  return {
    rawText: 'سلام دنیا',
    tokenIds: [],
    tokenTimestampsSec: [],
    logProbSum: 0,
    decoderJoinerInvocations: 0,
    decodeTimeMs: 0,
    policyId: 'SPEED',
    decodingMethod: 'greedy_search',
    maxActivePaths: 1,
    blankPenalty: 0,
    contextTermsApplied: [],
    ...overrides,
  };
}

test('SHAHAB never fabricates word timings when RNNT emission timestamps are absent', () => {
  const words = projectBpeEmissionsToTimedWords({
    decoded: buildDecodedHypothesis(),
    vocab: ['<blk>', '▁سلام', '▁دنیا'],
    chunkOffsetSec: 3,
    chunkDurationSec: 2,
  });
  assert.deepEqual(words, []);
});

test('SHAHAB rejects incomplete or out-of-range RNNT timestamp evidence', () => {
  const vocab = ['<blk>', '▁سلام', '▁دنیا'];
  const mismatched = projectBpeEmissionsToTimedWords({
    decoded: buildDecodedHypothesis({ tokenIds: [1, 2], tokenTimestampsSec: [0.2] }),
    vocab,
    chunkOffsetSec: 0,
    chunkDurationSec: 1,
  });
  const outOfRange = projectBpeEmissionsToTimedWords({
    decoded: buildDecodedHypothesis({ tokenIds: [1, 2], tokenTimestampsSec: [0.2, 2.0] }),
    vocab,
    chunkOffsetSec: 0,
    chunkDurationSec: 1,
  });
  assert.deepEqual(mismatched, []);
  assert.deepEqual(outOfRange, []);
});

test('SHAHAB maps valid SentencePiece emission timestamps without claiming forced alignment', () => {
  const words = projectBpeEmissionsToTimedWords({
    decoded: buildDecodedHypothesis({ tokenIds: [1, 2], tokenTimestampsSec: [0.1, 0.7] }),
    vocab: ['<blk>', '▁سلام', '▁دنیا'],
    chunkOffsetSec: 5,
    chunkDurationSec: 1.2,
  });
  assert.equal(words.length, 2);
  assert.deepEqual(words.map((word) => word.rawText), ['سلام', 'دنیا']);
  assert.ok(words.every((word) => word.startSec >= 5 && word.endSec <= 6.2));
  assert.ok(words[0].startSec < words[1].startSec);
});

test('1. encodeMonoFloat32To16kWavBytes resamples 48kHz to valid 16kHz mono PCM16 RIFF WAV', () => {
  const pcm48k = new Float32Array(48_000); // 1 second
  for (let i = 0; i < pcm48k.length; i++) {
    pcm48k[i] = Math.sin((2 * Math.PI * 440 * i) / 48_000) * 0.5;
  }
  const wav = encodeMonoFloat32To16kWavBytes(pcm48k, 48_000);
  assert.equal(wav.byteLength, 44 + 16_000 * 2);
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const riff = String.fromCharCode(wav[0], wav[1], wav[2], wav[3]);
  const wave = String.fromCharCode(wav[8], wav[9], wav[10], wav[11]);
  assert.equal(riff, 'RIFF');
  assert.equal(wave, 'WAVE');
  assert.equal(view.getUint16(22, true), 1); // mono
  assert.equal(view.getUint32(24, true), 16_000); // 16 kHz
  assert.equal(view.getUint16(34, true), 16); // 16-bit PCM
});

test('HTTP DTO runtime validation rejects malformed status and 2xx transcript bodies', () => {
  assert.equal(isValidShahabRuntimeStatusResponse({
    available: true,
    modelLoaded: false,
    engine: 'SHAHAB_ZIPFORMER_TRANSDUCER',
    modelId: 'persian-zipformer-transducer',
    modelVersion: '1.0.0',
    runtime: 'shahab-zipformer-onnx-cpu',
    offlineOnlyEnforced: true,
    missingFiles: [],
    sampleAudioAvailable: false,
    activeJobCount: 0,
  }), true);
  assert.equal(isValidShahabRuntimeStatusResponse({ available: 'yes' }), false);
  assert.equal(isValidShahabTranscribeResponse({
    ok: true,
    transcript: {
      schemaVersion: 'avp.transcript.v1',
      transcriptVersion: 'tr-1',
      sourceAudioId: 'source-1',
      sourceAudioHash: 'a'.repeat(64),
      sampleRate: 16000,
      totalSourceSamples: 1600,
      language: 'fa',
      modelId: 'persian-zipformer-transducer',
      modelVersion: '1.0.0',
      runtime: 'shahab-zipformer-onnx-cpu',
      rawText: 'سلام',
      normalizedText: 'سلام',
      tokens: [{
        tokenId: 'token-1',
        rawText: 'سلام',
        normalizedText: 'سلام',
        startSample: 0,
        endSample: 1600,
        startSec: 0,
        endSec: 0.1,
        confidence: null,
        timestampGranularity: 'SEGMENT_ESTIMATED',
      }],
      timestampGranularity: 'SEGMENT',
      realTimeFactor: 1,
      processingTimeMs: 100,
      offlineVerified: true,
    },
    metrics: {
      modelId: 'persian-zipformer-transducer',
      upstreamModelId: 'ramin-mahmoodi/persian-zipformer-asr',
      runtime: 'shahab-zipformer-onnx-cpu',
      durationSec: 0.1,
      processingTimeMs: 100,
      realTimeFactor: 1,
      tokenCount: 1,
      offlineVerified: true,
    },
  }), true);
  assert.equal(isValidShahabTranscribeResponse({
    ok: true,
    transcript: { schemaVersion: 'avp.transcript.v1', tokens: [{ confidence: NaN }] },
  }), false);
});

test('2. Missing model directory reports unavailable and fails with MODEL_NOT_AVAILABLE', async () => {
  const missingDir = path.resolve(process.cwd(), 'models/__nonexistent_shahab_dir__');
  const runtime = new ShahabZipformerAsrRuntime({ modelDir: missingDir });
  const status = runtime.getRuntimeStatus();
  assert.equal(status.available, false);
  assert.equal(status.missingFiles.length, 4);
  assert.equal(status.sampleAudioAvailable, false);

  const silenceWav = Buffer.from(encodeMonoFloat32To16kWavBytes(new Float32Array(16_000), 16_000));
  await assert.rejects(
    () =>
      runtime.transcribe({
        sourceAudioId: 'aud_missing',
        audioBytes: silenceWav,
        filename: 'silence.wav',
      }),
    (err: unknown) =>
      err instanceof ShahabZipformerRuntimeError && err.code === 'MODEL_NOT_AVAILABLE',
  );
});

test('Zipformer runtime synchronous unload does not report completion before async disposal finishes', () => {
  const runtime = new ShahabZipformerAsrRuntime({
    modelDir: path.resolve(process.cwd(), 'models/__nonexistent_shahab_dir__'),
  });
  const result = runtime.unload();
  assert.equal(result.unloaded, false);
  assert.ok(result.rssMb > 0);
});

test('Zipformer repeated initialization reuses one adapter and repeated disposal releases it once', async () => {
  const modelDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shahab-runtime-reuse-'));
  for (const name of ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt']) {
    fs.writeFileSync(path.join(modelDir, name), 'model');
  }
  const runtime = new ShahabZipformerAsrRuntime({ modelDir });
  const originalInitializeRuntime = SHAHABFrozenModelAdapter.prototype.initializeRuntime;
  const originalDispose = SHAHABFrozenModelAdapter.prototype.dispose;
  let initializeCalls = 0;
  let disposeCalls = 0;
  SHAHABFrozenModelAdapter.prototype.initializeRuntime = async () => {
    initializeCalls++;
  };
  SHAHABFrozenModelAdapter.prototype.dispose = async () => {
    disposeCalls++;
  };
  const ensureReady = Reflect.get(runtime, 'ensureAdapterReady') as () => Promise<unknown>;

  try {
    const first = await ensureReady.call(runtime);
    const second = await ensureReady.call(runtime);
    assert.equal(first, second);
    assert.equal(initializeCalls, 1);
    await runtime.dispose();
    await runtime.dispose();
    assert.equal(disposeCalls, 1);
    assert.equal(Reflect.get(runtime, 'adapter'), null);
    assert.equal(Reflect.get(runtime, 'loadedFilesSignature'), null);
  } finally {
    SHAHABFrozenModelAdapter.prototype.initializeRuntime = originalInitializeRuntime;
    SHAHABFrozenModelAdapter.prototype.dispose = originalDispose;
    fs.rmSync(modelDir, { recursive: true, force: true });
  }
});

test('Zipformer failed initialization preserves both initialization and disposal failures', async () => {
  const modelDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shahab-runtime-init-failure-'));
  for (const name of ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt']) {
    fs.writeFileSync(path.join(modelDir, name), 'model');
  }
  const runtime = new ShahabZipformerAsrRuntime({ modelDir });
  const originalInitializeRuntime = SHAHABFrozenModelAdapter.prototype.initializeRuntime;
  const originalDispose = SHAHABFrozenModelAdapter.prototype.dispose;
  SHAHABFrozenModelAdapter.prototype.initializeRuntime = async () => {
    throw new Error('initialization failed');
  };
  SHAHABFrozenModelAdapter.prototype.dispose = async () => {
    throw new Error('disposal failed');
  };
  const ensureReady = Reflect.get(runtime, 'ensureAdapterReady') as () => Promise<unknown>;

  try {
    await assert.rejects(ensureReady.call(runtime), (error: unknown) =>
      error instanceof AggregateError &&
      error.errors.some((cause) => cause instanceof Error && cause.message === 'initialization failed') &&
      error.errors.some((cause) => cause instanceof Error && cause.message === 'disposal failed'),
    );
    assert.equal(Reflect.get(runtime, 'adapter'), null);
    assert.equal(Reflect.get(runtime, 'loadedFilesSignature'), null);
  } finally {
    SHAHABFrozenModelAdapter.prototype.initializeRuntime = originalInitializeRuntime;
    SHAHABFrozenModelAdapter.prototype.dispose = originalDispose;
    fs.rmSync(modelDir, { recursive: true, force: true });
  }
});

test('Zipformer stale-model replacement invalidates the adapter even when disposal rejects', async () => {
  const modelDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shahab-stale-model-'));
  for (const name of ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt']) {
    fs.writeFileSync(path.join(modelDir, name), 'model');
  }
  const runtime = new ShahabZipformerAsrRuntime({ modelDir });
  const adapter = { dispose: async () => { throw new Error('release failed'); } };
  Reflect.set(runtime, 'adapter', adapter);
  Reflect.set(runtime, 'loadedFilesSignature', 'stale-signature');
  const ensureReady = Reflect.get(runtime, 'ensureAdapterReady') as () => Promise<unknown>;

  try {
    await assert.rejects(ensureReady.call(runtime), /release failed/);
    assert.equal(Reflect.get(runtime, 'adapter'), null);
    assert.equal(Reflect.get(runtime, 'loadedFilesSignature'), null);
  } finally {
    fs.rmSync(modelDir, { recursive: true, force: true });
  }
});

test('Zipformer missing-model handling invalidates the adapter before propagating disposal failure', async () => {
  const runtime = new ShahabZipformerAsrRuntime({
    modelDir: path.resolve(process.cwd(), 'models/__missing_after_load__'),
  });
  const adapter = { dispose: async () => { throw new Error('release failed'); } };
  Reflect.set(runtime, 'adapter', adapter);
  Reflect.set(runtime, 'loadedFilesSignature', 'previous-signature');
  const ensureReady = Reflect.get(runtime, 'ensureAdapterReady') as () => Promise<unknown>;

  await assert.rejects(ensureReady.call(runtime), /release failed/);
  assert.equal(Reflect.get(runtime, 'adapter'), null);
  assert.equal(Reflect.get(runtime, 'loadedFilesSignature'), null);
});

test('Zipformer unload propagates disposal failures, clears ownership, and repeated disposal is safe', async () => {
  const runtime = new ShahabZipformerAsrRuntime({
    modelDir: path.resolve(process.cwd(), 'models/__missing_after_load__'),
  });
  let disposeCalls = 0;
  const adapter = {
    dispose: async () => {
      disposeCalls++;
      throw new Error('release failed');
    },
  };
  Reflect.set(runtime, 'adapter', adapter);
  Reflect.set(runtime, 'loadedFilesSignature', 'loaded-signature');

  await assert.rejects(runtime.unloadAsync(), /release failed/);
  assert.equal(Reflect.get(runtime, 'adapter'), null);
  assert.equal(Reflect.get(runtime, 'loadedFilesSignature'), null);
  const secondUnload = await runtime.unloadAsync();
  assert.equal(secondUnload.unloaded, false);
  assert.ok(secondUnload.rssMb > 0);
  await runtime.dispose();
  await runtime.dispose();
  assert.equal(disposeCalls, 1);
});

test('Server composition root keeps Sherpa as the smart-edit default and Zipformer explicit/experimental', () => {
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  const routerSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/workflow/SmartAudioEditHttpRouter.ts'),
    'utf8',
  );
  assert.match(serverSrc, /new ShahabZipformerAsrRuntime/);
  assert.doesNotMatch(serverSrc, /useExperimentalZipformer\s*:\s*true/);
  assert.match(routerSrc, /Koochik\/Sherpa remains the production Engine 01 default/);
  assert.match(routerSrc, /useExperimentalZipformer === true/);
});

test('SDK initialization is single-owner and failure cleanup owns adapter disposal', () => {
  const sdkSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/shahab/sdk/ShahabSdk.ts'),
    'utf8',
  );
  assert.match(sdkSrc, /initializationPromise/);
  assert.match(sdkSrc, /await adapter\.dispose\(\)\.catch/);
  assert.match(sdkSrc, /if \(this\.initializationPromise\)/);
});

test('SDK concurrent initialization shares one in-flight lifecycle', async () => {
  const sdk = createShahabSdkEngine({
    modelDir: path.resolve(process.cwd(), 'models/__nonexistent_sdk_model_dir__'),
  });
  const first = sdk.initialize();
  const second = sdk.initialize();
  await assert.rejects(first, (err: unknown) =>
    err instanceof Error && err.message.includes('Required model artifact'),
  );
  await assert.rejects(second, (err: unknown) =>
    err instanceof Error && err.message.includes('Required model artifact'),
  );
  await sdk.dispose();
});

test('SDK rejects symlink-backed file audio and idempotency-key payload reuse conflicts', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shahab-sdk-security-'));
  const realFile = path.join(tmpDir, 'audio.wav');
  const linkFile = path.join(tmpDir, 'linked.wav');
  fs.writeFileSync(realFile, Buffer.from(encodeMonoFloat32To16kWavBytes(new Float32Array(1600), 16000)));
  fs.symlinkSync(realFile, linkFile);
  const sdk = createShahabSdkEngine({
    modelDir: path.resolve(process.cwd(), 'models/__nonexistent_sdk_model_dir__'),
    authorizedWorkspaceRoot: tmpDir,
  });
  await assert.rejects(
    () =>
      sdk.submitTranscription({
        apiVersion: '1.0.0',
        requestId: 'req-file',
        idempotencyKey: 'idem-file',
        executionMode: 'LOCAL',
        audioSource: {
          sourceKind: 'FILE_BACKED_WAV',
          sourceId: 'source-file',
          sampleRateHz: 16000,
          channels: 1,
          sampleFormat: 'WAV_BYTES',
          endianness: 'LITTLE_ENDIAN',
          frameCount: 1600,
          timelineOriginSec: 0,
          timestampModel: 'ZERO_BASED_SOURCE_RELATIVE',
          endOfStream: true,
          ownershipPolicy: 'COPIED_ON_INGEST_IMMUTABLE',
          filePath: linkFile,
        },
        authorization: {
          tenantOrProjectId: 'proj-security',
          callerIdentity: 'security-test',
          explicitCloudConsent: false,
        },
      }),
    (err: unknown) => err instanceof Error && err.message.includes('Symlinked'),
  );
  const wavA = Buffer.from(encodeMonoFloat32To16kWavBytes(new Float32Array(1600).fill(0.1), 16000));
  const wavB = Buffer.from(encodeMonoFloat32To16kWavBytes(new Float32Array(1600).fill(0.2), 16000));
  const baseRequest = {
    apiVersion: '1.0.0',
    requestId: 'req-idem',
    idempotencyKey: 'idem-audio',
    executionMode: 'LOCAL' as const,
    authorization: {
      tenantOrProjectId: 'proj-security',
      callerIdentity: 'security-test',
      explicitCloudConsent: false,
    },
  };
  await sdk.submitTranscription({
    ...baseRequest,
    audioSource: {
      sourceKind: 'WAV_BYTE_BUFFER',
      sourceId: 'source-a',
      sampleRateHz: 16000,
      channels: 1,
      sampleFormat: 'WAV_BYTES',
      endianness: 'LITTLE_ENDIAN',
      frameCount: 1600,
      timelineOriginSec: 0,
      timestampModel: 'ZERO_BASED_SOURCE_RELATIVE',
      endOfStream: true,
      ownershipPolicy: 'COPIED_ON_INGEST_IMMUTABLE',
      wavBytes: new Uint8Array(wavA),
    },
  });
  await assert.rejects(
    () =>
      sdk.submitTranscription({
        ...baseRequest,
        requestId: 'req-idem-b',
        audioSource: {
          sourceKind: 'WAV_BYTE_BUFFER',
          sourceId: 'source-b',
          sampleRateHz: 16000,
          channels: 1,
          sampleFormat: 'WAV_BYTES',
          endianness: 'LITTLE_ENDIAN',
          frameCount: 1600,
          timelineOriginSec: 0,
          timestampModel: 'ZERO_BASED_SOURCE_RELATIVE',
          endOfStream: true,
          ownershipPolicy: 'COPIED_ON_INGEST_IMMUTABLE',
          wavBytes: new Uint8Array(wavB),
        },
      }),
    (err: unknown) => err instanceof Error && err.message.includes('Idempotency key'),
  );
  await sdk.dispose();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('SDK verifies the opened regular file, rejects symlinked parents and escapes, and safely reads without O_NOFOLLOW', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shahab-sdk-fd-confinement-'));
  const actualDir = path.join(tmpDir, 'actual');
  const linkedDir = path.join(tmpDir, 'linked');
  const audioPath = path.join(actualDir, 'audio.wav');
  const replacementPath = path.join(actualDir, 'replacement.wav');
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shahab-sdk-outside-'));
  const outsidePath = path.join(outsideDir, 'outside.wav');
  fs.mkdirSync(actualDir);
  fs.symlinkSync(actualDir, linkedDir, 'dir');
  fs.writeFileSync(audioPath, 'authorized-audio');
  fs.writeFileSync(replacementPath, 'replacement-audio');
  fs.writeFileSync(outsidePath, 'outside-audio');
  const sdk = createShahabSdkEngine({
    modelDir: path.resolve(process.cwd(), 'models/__nonexistent_sdk_model_dir__'),
    authorizedWorkspaceRoot: tmpDir,
    maxPayloadBytes: 64,
  });
  const readConfinedWavFile = Reflect.get(sdk, 'readConfinedWavFile') as (
    filePath: string,
    noFollowFlag?: number,
  ) => Buffer;
  const read = (filePath: string, noFollowFlag?: number) =>
    readConfinedWavFile.call(sdk, filePath, noFollowFlag);

  try {
    assert.throws(() => read(path.join(linkedDir, 'audio.wav')), /Symlinked audio paths/);
    assert.throws(() => read(outsidePath), /outside the authorized workspace/);
    assert.throws(() => read(actualDir), /regular file/);

    // Zero simulates a platform without O_NOFOLLOW; descriptor path and inode checks still apply.
    assert.deepEqual(read(audioPath, 0), Buffer.from('authorized-audio'));

    const originalOpenSync = fs.openSync;
    const canonicalAudioPath = fs.realpathSync(audioPath);
    let replaced = false;
    try {
      fs.openSync = ((targetPath: fs.PathLike, flags: fs.OpenMode, mode?: number) => {
        if (!replaced && targetPath.toString() === canonicalAudioPath) {
          replaced = true;
          fs.renameSync(replacementPath, audioPath);
        }
        return originalOpenSync(targetPath, flags, mode);
      }) as typeof fs.openSync;
      assert.throws(
        () => read(audioPath, 0),
        /Opened audio file could not be verified/,
        'A path replacement between stat and open must not change the opened payload.',
      );
      assert.equal(replaced, true);
    } finally {
      fs.openSync = originalOpenSync;
    }
  } finally {
    await sdk.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

test(
  '3. Real SHAHAB Zipformer runtime transcribes bundled Persian sample.wav with valid monotonic tokens and runs SmartAudioEditPipeline',
  { skip: process.env.SHAHAB_ENABLE_EXPERIMENTAL_ZIPFORMER === '1' && ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt', 'sample.wav'].every((name) => fs.existsSync(path.join(DEFAULT_SHAHAB_ZIPFORMER_MODEL_DIR, name))) ? false : 'Experimental custom ONNX Zipformer decoder remains gated: official Sherpa-ONNX reference transcribes this model, but the custom WASM decoder has not achieved parity; production uses the validated Sherpa CTC path.' },
  async () => {
  const runtime = new ShahabZipformerAsrRuntime({ modelDir: DEFAULT_SHAHAB_ZIPFORMER_MODEL_DIR });
  try {
    const status = runtime.getRuntimeStatus();
    assert.equal(status.available, true, 'Expected verified Zipformer weights on disk');
    assert.equal(status.sampleAudioAvailable, true, 'Expected bundled sample.wav on disk');
    assert.equal(status.missingFiles.length, 0);

    const sample = runtime.getBundledSampleAudioPath();
    assert.ok(sample && fs.existsSync(sample.filePath));
    const wavBytes = fs.readFileSync(sample.filePath);

    // 3A. Direct runtime transcription
    const { transcript, metrics } = await runtime.transcribe({
      sourceAudioId: 'aud_sample_persian',
      audioBytes: wavBytes,
      filename: 'sample.wav',
      decodePolicy: 'SPEED',
    });

    assert.equal(transcript.offlineVerified, true);
    assert.equal(transcript.runtime, 'shahab-zipformer-onnx-cpu');
    assert.equal(transcript.modelId, 'persian-zipformer-transducer');
    assert.ok(transcript.rawText.trim().length > 0, 'Expected non-empty Persian verbatim transcript');
    assert.ok(transcript.tokens.length > 0, 'Expected non-empty timed tokens');
    assert.ok(metrics.realTimeFactor > 0);
    assert.ok(metrics.durationSec > 1);

    for (let i = 0; i < transcript.tokens.length; i++) {
      const tok = transcript.tokens[i];
      assert.equal(tok.timestampGranularity, 'SEGMENT_ESTIMATED');
      assert.ok(tok.startSample >= 0);
      assert.ok(tok.endSample > tok.startSample);
      assert.ok(tok.endSample <= transcript.totalSourceSamples);
      if (i > 0) {
        assert.ok(tok.startSample >= transcript.tokens[i - 1].startSample);
      }
    }

    // Verify browser token projection helper produces valid flick ranges
    const uiTokens = mapShahabResponseToPersianWordTokens({
      response: { ok: true, transcript, metrics },
      trackId: 'track-1',
      speakerName: 'گوینده فارسی',
    });
    assert.equal(uiTokens.length, transcript.tokens.length);
    assert.ok(uiTokens.every((t) => t.range.endFlicks > t.range.startFlicks));

    // 3B. Silent audio produces 0 words (never hallucinates speech)
    const silenceWav = Buffer.from(encodeMonoFloat32To16kWavBytes(new Float32Array(16_000), 16_000));
    const silentOut = await runtime.transcribe({
      sourceAudioId: 'aud_silence',
      audioBytes: silenceWav,
      filename: 'silence.wav',
      decodePolicy: 'SPEED',
    });
    assert.equal(silentOut.transcript.tokens.length, 0);
    assert.equal(silentOut.transcript.rawText, '');

    // 3C. Full Engine 01 (SHAHAB Zipformer) -> Engine 02 (Smart Edit Decision) pipeline
    const pipeline = new SmartAudioEditPipeline({ asrEngine: runtime });
    const imported = pipeline.importAndNormalizeAudio({
      audioFilePath: sample.filePath,
      filename: 'sample.wav',
    });
    const afterAsr = await pipeline.transcribe({
      job: imported.job,
      session: imported.session,
      audio: imported.audio,
      languageHint: 'fa',
    });
    assert.ok(afterAsr.session.transcript);
    assert.ok(afterAsr.session.transcript.tokens.length > 0);
    assert.equal(afterAsr.session.transcript.modelId, 'persian-zipformer-transducer');

    const afterE02 = await pipeline.analyzeAndGenerateEdl({
      job: afterAsr.job,
      session: afterAsr.session,
      audio: imported.audio,
    });
    assert.equal(afterE02.job.status, 'WAITING_USER_APPROVAL');
    assert.ok(afterE02.session.edl);
    assert.equal(afterE02.session.edl.validation.isValid, true);
  } finally {
    await runtime.dispose();
  }
  },
);
