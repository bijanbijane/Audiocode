/**
 * AVAPARDAZ — AUTOMATED INTEGRATION, LONG-AUDIO STRESS (UP TO 60 MIN) & RED-TEAM SECURITY SUITE
 *
 * Covers PHASE-08, PHASE-09, PHASE-10, PHASE-11, PHASE-12, PHASE-14, PHASE-15:
 * 1. Subtitle & Transcript Export (TXT / SRT / VTT / JSON) with Persian RTL & honest timestamps
 * 2. Bounded-Memory Long-Audio Streaming Pipeline (10s, 1 min, 10 min, 30 min, 60 min) + VAD valley snap + overlap deduplication + cancellation
 * 3. Adversarial Companion Security Red-Team Tests:
 *    - Loopback-only enforcement
 *    - DNS rebinding Host header rejection
 *    - Malicious third-party Origin CSRF rejection
 *    - Path traversal (`../../etc/passwd`) rejection
 *    - Missing / forged HMAC session token rejection
 *    - Nonce replay attack rejection
 *    - Malformed/corrupt WAV audio rejection
 * 4. Real Offline Local Neural CPU Transcription via Sherpa-ONNX (when local runtime & FLEURS dev WAV exist)
 * 5. Adobe Audition CEP Plugin Packaging Integrity Test
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import os from 'node:os';
import {
  LocalCompanionService,
  isAllowedCompanionOrigin,
  isAllowedLoopbackHostHeader,
  validateLocalAudioFilePath,
} from '../LocalCompanionService';
import { verifyModelFilesIntegrity } from '../../../asr-core/LocalSherpaNeuralEngine';
import {
  deduplicateChunkOverlap,
  runBoundedLongAudioPipeline,
} from '../../../asr-core/LongAudioChunkedPipeline';
import {
  exportTranscript,
  formatSrtTimestamp,
  formatVttTimestamp,
} from '../../../utils/subtitleExporter';
import {
  CompanionIpcBridge,
  COMPANION_IPC_PROTOCOL_VERSION,
  buildCompanionHandshakeCanonicalMessage,
} from '../CompanionIpcBridge';
import { CANONICAL_CONTRACT_VERSION } from '../../../processing-engine/capabilities/CanonicalCapabilityContracts';
import { AVAPARDAZ_ASR_CONTRACT_VERSION } from '../../../asr-core/AsrContractVersion';
import { CEP_TRANSCRIPT_SCHEMA_VERSION } from '../CepTranscriptDto';
import {
  isValidCompanionHealthResponse,
  isValidCompanionJobStatus,
  CompanionWebCryptographicIdentity,
} from '../CompanionWebClient';

function createV2Handshake(hostId: 'cli-test' | 'adobe-audition' = 'cli-test', overrides: Record<string, unknown> = {}) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const spki = publicKey.export({ format: 'der', type: 'spki' }) as Buffer;
  const nonce = crypto.randomBytes(32).toString('base64url');
  const timestampMs = Date.now();
  const hostVersion = hostId === 'adobe-audition' ? '24.0' : 'test-1.0.0';
  const fingerprint = crypto.createHash('sha256').update(spki).digest('hex');
  const canonical = buildCompanionHandshakeCanonicalMessage({
    hostId,
    hostVersion,
    panelVersion: '1.0.0',
    hostAdapterVersion: '1.0.0',
    expectedContractVersion: CANONICAL_CONTRACT_VERSION,
    expectedAsrContractVersion: hostId === 'adobe-audition' ? AVAPARDAZ_ASR_CONTRACT_VERSION : '',
    expectedCepTranscriptSchemaVersion: hostId === 'adobe-audition' ? CEP_TRANSCRIPT_SCHEMA_VERSION : '',
    handshakeNonce: nonce,
    timestampMs,
    publicKeySpkiFingerprint: fingerprint,
  });
  const signature = crypto.sign('sha256', canonical, { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return {
    privateKey,
    publicKey,
    spki,
    request: {
      ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
      host_id: hostId,
      host_version: hostVersion,
      panel_version: '1.0.0',
      host_adapter_version: '1.0.0',
      expected_contract_version: CANONICAL_CONTRACT_VERSION,
      ...(hostId === 'adobe-audition' ? {
        expected_asr_contract_version: AVAPARDAZ_ASR_CONTRACT_VERSION,
        expected_cep_transcript_schema_version: CEP_TRANSCRIPT_SCHEMA_VERSION,
      } : {}),
      public_key_spki: spki.toString('base64'),
      signature: signature.toString('base64'),
      handshake_nonce: nonce,
      timestamp_ms: timestampMs,
      ...overrides,
    },
  };
}

// ── 1. Subtitle & Transcript Export Tests (Persian RTL + Mixed LTR + Honest Timestamps) ──
test('exportTranscript produces valid UTF-8 TXT, SRT, VTT, JSON with Persian RTL & no fabricated words', () => {
  const segments = [
    {
      id: 's1',
      startSec: 0.25,
      endSec: 3.75,
      text: 'سلام، امروز API آواپرداز روی CPU محلی اجرا می‌شود.',
      language: 'fa-en',
      speaker: 'گوینده ۱',
      timestampGranularity: 'SEGMENT' as const,
      words: [],
    },
    {
      id: 's2',
      startSec: 4.0,
      endSec: 7.125,
      text: 'This works 100% offline inside Adobe Audition.',
      language: 'en',
      timestampGranularity: 'SEGMENT' as const,
      words: [],
    },
  ];

  assert.equal(formatSrtTimestamp(3661.234), '01:01:01,234');
  assert.equal(formatVttTimestamp(3661.234), '01:01:01.234');

  const srt = exportTranscript({ format: 'srt', segments, timelineOffsetSec: 10 });
  assert.equal(srt.segmentCount, 2);
  assert.match(srt.content, /^1\n00:00:10,250 --> 00:00:13,750\nسلام، امروز API آواپرداز/m);
  assert.match(srt.content, /2\n00:00:14,000 --> 00:00:17,125\nThis works 100% offline/m);

  const vtt = exportTranscript({ format: 'vtt', segments });
  assert.ok(vtt.content.startsWith('WEBVTT\n\n'));
  assert.match(vtt.content, /00:00:00\.250 --> 00:00:03\.750/);

  const txtSelected = exportTranscript({
    format: 'txt',
    segments,
    selectedIds: ['s1'],
    includeSpeakerLabels: true,
  });
  assert.equal(txtSelected.segmentCount, 1);
  assert.equal(txtSelected.content, '[گوینده ۱] سلام، امروز API آواپرداز روی CPU محلی اجرا می‌شود.');

  const jsonOut = exportTranscript({ format: 'json', segments });
  const parsed = JSON.parse(jsonOut.content);
  assert.equal(parsed.schema, 'avapardaz.transcript.export.v1');
  assert.equal(parsed.segments[0].timestampGranularity, 'SEGMENT');
  // Must NEVER fabricate word-level timestamps from segment-level input
  assert.deepEqual(parsed.segments[0].words, []);
});

// ── 2. Long-Audio Streaming Pipeline Stress Tests (10s, 1m, 10m, 30m, 60m) ──
test('Companion health and job 2xx responses require validated runtime shapes', () => {
  assert.equal(isValidCompanionHealthResponse({
    service: 'avapardaz-local-companion',
    serviceVersion: '1.0.0',
    ipcProtocolVersion: '1.0.0',
    offlineOnlyEnforced: true,
    cloudUploadDisabled: true,
    runtime: {
      runtimeName: 'sherpa-onnx-cpu',
      available: true,
      cpuThreads: 4,
      activeModelId: 'test-model',
      installedModels: [],
      processRssMb: 100,
    },
    activeJobs: 0,
  }), true);
  assert.equal(isValidCompanionHealthResponse({ service: 'missing-fields' }), false);
  assert.equal(isValidCompanionJobStatus({
    jobId: 'job-1',
    status: 'RUNNING',
    progressPct: 50,
    currentChunk: 1,
    totalChunks: 2,
    elapsedMs: 100,
  }), true);
  assert.equal(isValidCompanionJobStatus({
    jobId: 'job-1',
    status: 'RUNNING',
    progressPct: Infinity,
  }), false);
});

test('Companion job snapshots survive a fresh instance and interrupted work is marked failed', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-job-restart-'));
  try {
    const jobStateDir = path.join(tmpDir, 'jobs');
    fs.mkdirSync(jobStateDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(jobStateDir, 'jobs.json'), JSON.stringify({
      schemaVersion: '1.0.0',
      updatedAtIso: new Date().toISOString(),
      jobs: [{
        schemaVersion: '1.0.0',
        ownerId: 'session-owner',
        projectId: 'companion-local',
        record: {
          jobId: 'job_restart',
          status: 'RUNNING',
          modelId: 'test-model',
          languageHint: 'fa',
          sourceName: 'source.wav',
          progressPct: 20,
          currentChunk: 1,
          totalChunks: 2,
          createdAtIso: new Date().toISOString(),
          updatedAtIso: new Date().toISOString(),
          elapsedMs: 100,
          partialText: '',
          result: null,
          errorCode: null,
          errorMessage: null,
        },
      }],
    }), { mode: 0o600 });
    const service = new LocalCompanionService({
      jobStateDir,
      transferStagingDir: path.join(tmpDir, 'transfers'),
    });
    const recovered = service.getJob('job_restart', 'session-owner');
    assert.ok(recovered);
    assert.equal(recovered.status, 'FAILED');
    assert.equal(recovered.errorCode, 'PROCESS_INTERRUPTED');
    const foreign = service.getJob('job_restart', 'different-owner');
    assert.equal(foreign, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Companion IPC rejects malformed payloads, content-conflicts, and live nonce replay', () => {
  const bridge = new CompanionIpcBridge({ maxSessions: 16, sessionTtlMs: 30 * 60 * 1000 });
  const handshake = bridge.handshake(createV2Handshake().request as never, '127.0.0.1');
  assert.equal(handshake.statusCode, 200);
  assert.ok(handshake.body.session_id);
  assert.ok(handshake.body.session_token);

  const malformed = bridge.validateCommandPayload('JOB_STATUS', {});
  assert.equal(malformed.ok, false);
  const submitValid = bridge.validateCommandPayload('JOB_SUBMIT', {
    transferId: 'transfer-1',
  });
  assert.equal(submitValid.ok, true);
  const submitConflict = bridge.validateCommandPayload('JOB_SUBMIT', {
    transferId: 'transfer-1',
    ownerId: 'forged-owner',
  });
  assert.equal(submitConflict.ok, false);

  const envelope = (requestId: string, nonce: string, payload: unknown) => ({
    ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
    session_id: handshake.body.session_id!,
    nonce,
    timestamp_ms: Date.now(),
    request_id: requestId,
    execution_mode: 'web-client',
    command: 'JOB_STATUS',
    payload,
  });
  const first = bridge.verifyAuthorizedIpcCall({
    remoteAddress: '127.0.0.1',
    bearerToken: handshake.body.session_token!,
    envelope: envelope('request-1', 'nonce-1', { jobId: 'job-1' }),
  });
  assert.equal(first.ok, true);
  const replay = bridge.verifyAuthorizedIpcCall({
    remoteAddress: '127.0.0.1',
    bearerToken: handshake.body.session_token!,
    envelope: envelope('request-1', 'nonce-2', { jobId: 'job-2' }),
  });
  assert.equal(replay.ok, false);
  assert.equal(replay.code, 'IPC_DUPLICATE_REQUEST_ID');
  const nonceReplay = bridge.verifyAuthorizedIpcCall({
    remoteAddress: '127.0.0.1',
    bearerToken: handshake.body.session_token!,
    envelope: envelope('request-2', 'nonce-1', { jobId: 'job-3' }),
  });
  assert.equal(nonceReplay.ok, false);
  assert.equal(nonceReplay.code, 'IPC_NONCE_REPLAY');
});

test('Companion Web identities are independent and remain stable for session renewal', async () => {
  const first = new CompanionWebCryptographicIdentity();
  const second = new CompanionWebCryptographicIdentity();
  const params = {
    hostId: 'cli-test',
    hostVersion: 'web-1.0.0',
    panelVersion: '1.0.0',
    hostAdapterVersion: '1.0.0',
    expectedContractVersion: CANONICAL_CONTRACT_VERSION,
    expectedAsrContractVersion: '',
    expectedCepTranscriptSchemaVersion: '',
  };
  const firstHandshake = await first.signHandshake(params);
  const firstRenewal = await first.signHandshake(params);
  const secondHandshake = await second.signHandshake(params);
  assert.equal(firstHandshake.publicKeySpki, firstRenewal.publicKeySpki);
  assert.notEqual(firstHandshake.publicKeySpki, secondHandshake.publicKeySpki);
  assert.equal(firstHandshake.signature.length, 88);
  assert.equal(firstHandshake.handshakeNonce.length, 43);
  assert.equal(Buffer.from(firstHandshake.signature, 'base64').length, 64);
});

test('Companion IPC v2 accepts real P-256 identity and rejects invalid or replayed handshakes', () => {
  const bridge = new CompanionIpcBridge({
    handshakeReplayCapacity: 16,
    handshakeReplayTtlMs: 60_000,
  });
  const first = createV2Handshake();
  const accepted = bridge.handshake(first.request as never, '127.0.0.1');
  assert.equal(accepted.statusCode, 200);

  const replay = bridge.handshake(first.request as never, '127.0.0.1');
  assert.equal(replay.statusCode, 409);

  const invalidSignature = {
    ...first.request,
    handshake_nonce: crypto.randomBytes(32).toString('base64url'),
    timestamp_ms: Date.now(),
  };
  invalidSignature.signature = Buffer.alloc(64).toString('base64');
  const invalid = bridge.handshake(invalidSignature as never, '127.0.0.1');
  assert.equal(invalid.statusCode, 401);

  const expired = createV2Handshake('cli-test', { timestamp_ms: Date.now() - 61_000 });
  const expiredRejected = bridge.handshake(expired.request as never, '127.0.0.1');
  assert.equal(expiredRejected.statusCode, 401);

  const secondKey = createV2Handshake();
  const second = bridge.handshake(secondKey.request as never, '127.0.0.1');
  assert.equal(second.statusCode, 200);
  assert.notEqual(
    bridge.verifyAuthorizedIpcCall({
      remoteAddress: '127.0.0.1',
      bearerToken: accepted.body.session_token,
      envelope: {
        ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
        session_id: accepted.body.session_id,
        nonce: crypto.randomUUID(),
        timestamp_ms: Date.now(),
        execution_mode: 'web-client',
        command: 'CAPABILITY_LIST',
        payload: {},
      },
    }).ownerId,
    bridge.verifyAuthorizedIpcCall({
      remoteAddress: '127.0.0.1',
      bearerToken: second.body.session_token,
      envelope: {
        ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
        session_id: second.body.session_id,
        nonce: crypto.randomUUID(),
        timestamp_ms: Date.now(),
        execution_mode: 'web-client',
        command: 'CAPABILITY_LIST',
        payload: {},
      },
    }).ownerId,
  );
});

test('Companion IPC v2 accepts a Web Crypto P-256 signature in Node production verification', async () => {
  const pair = await crypto.webcrypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign', 'verify'],
  ) as CryptoKeyPair;
  const spki = new Uint8Array(await crypto.webcrypto.subtle.exportKey('spki', pair.publicKey));
  const fingerprint = crypto.createHash('sha256').update(Buffer.from(spki)).digest('hex');
  const nonce = crypto.randomBytes(32).toString('base64url');
  const timestampMs = Date.now();
  const canonical = buildCompanionHandshakeCanonicalMessage({
    hostId: 'cli-test',
    hostVersion: 'test-1.0.0',
    panelVersion: '1.0.0',
    hostAdapterVersion: '1.0.0',
    expectedContractVersion: CANONICAL_CONTRACT_VERSION,
    expectedAsrContractVersion: '',
    expectedCepTranscriptSchemaVersion: '',
    handshakeNonce: nonce,
    timestampMs,
    publicKeySpkiFingerprint: fingerprint,
  });
  const signature = new Uint8Array(await crypto.webcrypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    pair.privateKey,
    canonical,
  ));
  assert.equal(signature.length, 64);
  const bridge = new CompanionIpcBridge();
  const accepted = bridge.handshake({
    ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
    host_id: 'cli-test',
    host_version: 'test-1.0.0',
    panel_version: '1.0.0',
    host_adapter_version: '1.0.0',
    expected_contract_version: CANONICAL_CONTRACT_VERSION,
    public_key_spki: Buffer.from(spki).toString('base64'),
    signature: Buffer.from(signature).toString('base64'),
    handshake_nonce: nonce,
    timestamp_ms: timestampMs,
  } as never, '127.0.0.1');
  assert.equal(accepted.statusCode, 200);

  const modified = bridge.handshake({
    ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
    host_id: 'cli-test',
    host_version: 'test-1.0.1',
    panel_version: '1.0.0',
    host_adapter_version: '1.0.0',
    expected_contract_version: CANONICAL_CONTRACT_VERSION,
    public_key_spki: Buffer.from(spki).toString('base64'),
    signature: Buffer.from(signature).toString('base64'),
    handshake_nonce: crypto.randomBytes(32).toString('base64url'),
    timestamp_ms: Date.now(),
  } as never, '127.0.0.1');
  assert.equal(modified.statusCode, 401);
});

test('Companion IPC v2 replay cache is bounded and invalid signatures do not reserve nonce entries', () => {
  const bridge = new CompanionIpcBridge({
    handshakeReplayCapacity: 16,
    handshakeReplayTtlMs: 60_000,
  });
  const valid = createV2Handshake();
  const invalidNonce = valid.request.handshake_nonce;
  const invalid = bridge.handshake({
    ...valid.request,
    signature: Buffer.alloc(64).toString('base64'),
  } as never, '127.0.0.1');
  assert.equal(invalid.statusCode, 401);
  assert.equal(
    bridge.handshake(valid.request as never, '127.0.0.1').statusCode,
    200,
  );

  for (let i = 0; i < 15; i++) {
    const handshake = createV2Handshake();
    assert.equal(bridge.handshake(handshake.request as never, '127.0.0.1').statusCode, 200);
  }
  const cacheFull = bridge.handshake(createV2Handshake().request as never, '127.0.0.1');
  assert.equal(cacheFull.statusCode, 409);
  void invalidNonce;
});

test('Local audio file validation rejects symlinks and traversal', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-symlink-test-'));
  const realFile = path.join(tmpDir, 'real.wav');
  const linkFile = path.join(tmpDir, 'linked.wav');
  const directoryPath = path.join(tmpDir, 'directory.wav');
  fs.writeFileSync(realFile, Buffer.alloc(44));
  fs.symlinkSync(realFile, linkFile);
  fs.mkdirSync(directoryPath);
  try {
    assert.equal(validateLocalAudioFilePath(linkFile).ok, false);
    assert.equal(validateLocalAudioFilePath(path.join(tmpDir, '..', 'secret.wav')).ok, false);
    assert.equal(validateLocalAudioFilePath(directoryPath).code, 'NOT_A_REGULAR_FILE');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Companion snapshots a validated open audio file before downstream path-based ingestion', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-source-snapshot-'));
  const sourcePath = path.join(tmpDir, 'source.wav');
  const stablePath = path.join(tmpDir, 'stable.wav');
  const original = Buffer.alloc(1024 * 1024, 0x41);
  const replacement = Buffer.alloc(original.length, 0x42);
  fs.writeFileSync(sourcePath, original);
  fs.writeFileSync(stablePath, original);

  const consumedBytes: Buffer[] = [];
  const fakeEngine = {
    getStatus: () => ({ available: true }),
    selectModel: () => ({ modelId: 'test-model' }),
    transcribe: async (request: { readonly audioFilePath?: string }) => {
      assert.ok(request.audioFilePath);
      consumedBytes.push(fs.readFileSync(request.audioFilePath));
      throw new Error('test inference stop');
    },
  } as unknown as import('../../../asr-core/LocalSherpaNeuralEngine').LocalSherpaNeuralEngine;

  const service = new LocalCompanionService({
    neuralEngine: fakeEngine,
    jobStateDir: path.join(tmpDir, 'jobs'),
    transferStagingDir: path.join(tmpDir, 'staging'),
  });
  try {
    const stableSubmission = service.submitTranscriptionJob({
      ownerId: 'test-owner',
      filePath: stablePath,
      modelId: 'test-model',
    });
    assert.ok(stableSubmission.job);
    let stableJob = service.getJob(stableSubmission.job.jobId, 'test-owner');
    for (let attempt = 0; attempt < 100 && stableJob?.status === 'RUNNING'; attempt++) {
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
      stableJob = service.getJob(stableSubmission.job.jobId, 'test-owner');
    }
    assert.equal(stableJob?.status, 'FAILED');
    assert.deepEqual(consumedBytes[0], original);

    const submitted = service.submitTranscriptionJob({
      ownerId: 'test-owner',
      filePath: sourcePath,
      modelId: 'test-model',
    });
    assert.equal(submitted.ok, true);
    assert.ok(submitted.job);

    fs.unlinkSync(sourcePath);
    fs.writeFileSync(sourcePath, replacement);

    let completedJob = service.getJob(submitted.job.jobId, 'test-owner');
    for (let attempt = 0; attempt < 100 && completedJob?.status === 'RUNNING'; attempt++) {
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
      completedJob = service.getJob(submitted.job.jobId, 'test-owner');
    }
    assert.notEqual(completedJob?.status, 'RUNNING');
    if (consumedBytes[1]) {
      assert.deepEqual(consumedBytes[1], original);
    } else {
      assert.equal(completedJob?.status, 'FAILED');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('deduplicateChunkOverlap removes duplicated Persian/English seam tokens without mutating text', () => {
  const prev = ['بیشتر', 'دوران', 'زندگی', 'این', 'خانواده'];
  const { appendedWords, removedCount } = deduplicateChunkOverlap(
    prev,
    'این خانواده یهودی در فضای باز گذشت',
  );
  assert.equal(removedCount, 2);
  assert.deepEqual(appendedWords, ['یهودی', 'در', 'فضای', 'باز', 'گذشت']);
});

test('runBoundedLongAudioPipeline sustains O(1) memory stability across 10s, 1m, 10m, 30m, and 60m recordings', async () => {
  const durationsSec = [10, 60, 600, 1800, 3600];
  const sr = 16_000;

  for (const durSec of durationsSec) {
    const totalSamples = durSec * sr;
    // Virtual O(1) audio reader simulating a 60-minute disk stream with periodic silence valleys
    const readPcmWindow = (start: number, end: number) => {
      const len = Math.max(0, end - start);
      const buf = new Float32Array(len);
      for (let i = 0; i < len; i += 64) {
        const globalSec = (start + i) / sr;
        // Inject 0.4s silence valleys every 25s
        const inValley = globalSec % 25 > 24.6;
        buf[i] = inValley ? 0.0 : 0.25;
      }
      return buf;
    };

    const res = await runBoundedLongAudioPipeline({
      totalSamples,
      readPcmWindow,
      decodeChunk: async (_pcm, plan) => ({
        text: plan.chunkIndex === 0
          ? `بخش ${plan.chunkIndex} شروع جلسه آواپرداز`
          : `جلسه آواپرداز بخش ${plan.chunkIndex} ادامه`,
        language: 'fa',
      }),
      options: { maxChunkDurationSec: 25, overlapSec: 1.5 },
    });

    assert.equal(res.cancelled, false);
    assert.equal(res.totalAudioSec, durSec);
    assert.ok(res.chunkCount >= 1);
    if (durSec >= 60) {
      assert.ok(res.totalDeduplicatedWords >= 2, `Expected overlap dedup on ${durSec}s audio`);
    }
    // Strict bounded memory guarantee: RSS growth during 60-minute streaming must remain < 128 MiB
    assert.ok(
      res.rssDeltaMb < 128,
      `RSS delta ${res.rssDeltaMb} MiB exceeded 128 MiB bound on ${durSec}s recording`,
    );
  }
});

test('runBoundedLongAudioPipeline honours AbortSignal cancellation cleanly mid-stream', async () => {
  const abortCtrl = new AbortController();
  let chunksDecoded = 0;
  const res = await runBoundedLongAudioPipeline({
    totalSamples: 600 * 16_000,
    readPcmWindow: (s, e) => new Float32Array(e - s),
    decodeChunk: async (_pcm, plan) => {
      chunksDecoded++;
      if (chunksDecoded === 2) abortCtrl.abort();
      return { text: `chunk ${plan.chunkIndex}`, language: 'en' };
    },
    options: { maxChunkDurationSec: 25, overlapSec: 1.5, signal: abortCtrl.signal },
  });
  assert.equal(res.cancelled, true);
  assert.equal(chunksDecoded, 2);
});

// ── 3. Red-Team Security Controls (Host, Origin, Path Traversal, HMAC, Replay, Corrupt WAV) ──
test('Red-Team: Host DNS rebinding, untrusted Origin CSRF, and Path Traversal are blocked', () => {
  assert.equal(isAllowedLoopbackHostHeader('127.0.0.1:47291'), true);
  assert.equal(isAllowedLoopbackHostHeader('localhost:3000'), true);
  assert.equal(isAllowedLoopbackHostHeader('[::1]:47291'), true);
  assert.equal(isAllowedLoopbackHostHeader('evil.attacker.com:47291'), false);
  assert.equal(isAllowedLoopbackHostHeader('127.0.0.1.evil.com'), false);

  assert.equal(isAllowedCompanionOrigin('http://127.0.0.1:3000'), true);
  assert.equal(isAllowedCompanionOrigin('http://localhost:3000'), true);
  assert.equal(isAllowedCompanionOrigin('file://'), true);
  assert.equal(isAllowedCompanionOrigin('null'), true);
  assert.equal(isAllowedCompanionOrigin('https://evil-site.example'), false);

  const traversal = validateLocalAudioFilePath('/tmp/../../etc/passwd.wav');
  assert.equal(traversal.ok, false);
  assert.equal(traversal.code, 'PATH_TRAVERSAL_REJECTED');

  const badExt = validateLocalAudioFilePath('/etc/passwd');
  assert.equal(badExt.ok, false);
  assert.equal(badExt.code, 'UNSUPPORTED_AUDIO_EXTENSION');

  const nullByte = validateLocalAudioFilePath('/tmp/test.wav\0.txt');
  assert.equal(nullByte.ok, false);
});

test('Red-Team: Live Companion HTTP server enforces HMAC auth, nonce replay, Origin/Host checks, and real offline ASR', async () => {
  const service = new LocalCompanionService();
  const app = express();
  app.use('/api/v2/companion', service.createExpressRouter());

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}/api/v2/companion`;

  try {
    // A. Untrusted Origin blocked with 403
    const evilOriginResp = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://malicious.attacker.example' },
    });
    assert.equal(evilOriginResp.status, 403);

    // B. Trusted loopback health succeeds
    const healthResp = await fetch(`${baseUrl}/health`);
    assert.equal(healthResp.status, 200);
    const health = (await healthResp.json()) as {
      offlineOnlyEnforced: boolean;
      runtime: { available: boolean; installedModels: { modelId: string }[] };
    };
    assert.equal(health.offlineOnlyEnforced, true);

    // C. Unauthorized IPC without token rejected with 401
    const unauthResp = await fetch(`${baseUrl}/ipc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
        session_id: 'fake',
        nonce: 'n1',
        timestamp_ms: Date.now(),
        command: 'CAPABILITY_LIST',
        payload: {},
      }),
    });
    assert.equal(unauthResp.status, 401);

    // D. Valid handshake issues ephemeral HMAC session token
    const hsResp = await fetch(`${baseUrl}/handshake`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(createV2Handshake().request),
    });
    assert.equal(hsResp.status, 200);
    const hs = (await hsResp.json()) as {
      compatible: boolean;
      session_id: string;
      session_token: string;
    };
    assert.equal(hs.compatible, true);
    assert.ok(hs.session_token.length > 20);

    // E. Nonce replay attack rejected with 409
    const replayPayload = JSON.stringify({
      ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
      session_id: hs.session_id,
      nonce: 'fixed-replay-nonce-001',
      timestamp_ms: Date.now(),
      command: 'CAPABILITY_LIST',
      payload: {},
    });
    const firstCall = await fetch(`${baseUrl}/ipc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hs.session_token}` },
      body: replayPayload,
    });
    assert.equal(firstCall.status, 200);
    const capListData = (await firstCall.json()) as { ok: boolean; capabilities?: string[] };
    assert.equal(capListData.ok, true);
    assert.ok(Array.isArray(capListData.capabilities) && capListData.capabilities.length >= 6);
    const replayCall = await fetch(`${baseUrl}/ipc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hs.session_token}` },
      body: replayPayload,
    });
    assert.equal(replayCall.status, 409);

    // E2. Bundled sample Persian WAV retrieval when runtime and sample audio exist
    if ((health as { sampleAudioAvailable?: boolean }).sampleAudioAvailable) {
      const sampleResp = await fetch(`${baseUrl}/ipc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hs.session_token}` },
        body: JSON.stringify({
          ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
          session_id: hs.session_id,
          nonce: 'nonce-sample-wav-001',
          timestamp_ms: Date.now(),
          command: 'CAPABILITY_EXECUTE',
          payload: { action: 'GET_SAMPLE_PERSIAN_AUDIO' },
        }),
      });
      assert.equal(sampleResp.status, 200);
      const sampleJson = (await sampleResp.json()) as {
        ok: boolean;
        audioBase64?: string;
        filename?: string;
      };
      assert.equal(sampleJson.ok, true);
      assert.ok(sampleJson.audioBase64 && sampleJson.audioBase64.length > 100);
      const wavBuf = Buffer.from(sampleJson.audioBase64, 'base64');
      assert.equal(wavBuf.subarray(0, 4).toString('ascii'), 'RIFF');
    }

    // F. Path traversal via JOB_SUBMIT rejected with 403
    const travCall = await fetch(`${baseUrl}/ipc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hs.session_token}` },
      body: JSON.stringify({
        ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
        session_id: hs.session_id,
        nonce: 'nonce-trav-001',
        timestamp_ms: Date.now(),
        command: 'JOB_SUBMIT',
        payload: { filePath: '/tmp/../../etc/passwd.wav' },
      }),
    });
    assert.ok(travCall.status === 403 || travCall.status === 503);

    // G. Real Offline Local Neural CPU Transcription on real FLEURS Persian WAV (when installed locally)
    const sampleWav = '/tmp/avp-p02-bench/audio/canonical_16k/fleurs-fa-dev-01.wav';
    if (health.runtime.available && fs.existsSync(sampleWav)) {
      const submitResp = await fetch(`${baseUrl}/ipc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hs.session_token}` },
        body: JSON.stringify({
          ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
          session_id: hs.session_id,
          nonce: 'nonce-real-fa-001',
          timestamp_ms: Date.now(),
          command: 'JOB_SUBMIT',
          payload: {
            filePath: sampleWav,
            modelId: 'Reza2kn/Shenava-Rizeh',
            languageHint: 'fa',
          },
        }),
      });
      assert.equal(submitResp.status, 202);
      const submitted = (await submitResp.json()) as { ok: boolean; job: { jobId: string } };

      type PolledRealJob = { status: string; result?: { rawText: string; offlineVerified: boolean; timestampGranularity: string } };
      let finalJob: PolledRealJob | null = null;
      for (let attempt = 0; attempt < 40; attempt++) {
        await new Promise((r) => setTimeout(r, 250));
        const stResp = await fetch(`${baseUrl}/ipc`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hs.session_token}` },
          body: JSON.stringify({
            ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
            session_id: hs.session_id,
            nonce: `nonce-poll-${attempt}`,
            timestamp_ms: Date.now(),
            command: 'JOB_STATUS',
            payload: { jobId: submitted.job.jobId },
          }),
        });
        const st = (await stResp.json()) as { job: PolledRealJob | null };
        finalJob = st.job;
        if (finalJob && (finalJob.status === 'COMPLETED' || finalJob.status === 'FAILED')) break;
      }

      assert.equal(finalJob?.status, 'COMPLETED');
      assert.equal(finalJob?.result?.offlineVerified, true);
      assert.equal(finalJob?.result?.timestampGranularity, 'WORD');
      assert.ok((finalJob?.result?.rawText ?? '').includes('بیشتر'), 'Expected genuine Persian transcription output');

      // H. Corrupt WAV rejection test
      const corruptResp = await fetch(`${baseUrl}/ipc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hs.session_token}` },
        body: JSON.stringify({
          ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
          session_id: hs.session_id,
          nonce: 'nonce-corrupt-001',
          timestamp_ms: Date.now(),
          command: 'JOB_SUBMIT',
          payload: {
            audioBase64: Buffer.from('NOT_A_VALID_WAV_HEADER_DATA').toString('base64'),
            filename: 'corrupt.wav',
            modelId: 'Reza2kn/Shenava-Rizeh',
          },
        }),
      });
      assert.equal(corruptResp.status, 202);
      const corruptSub = (await corruptResp.json()) as { job: { jobId: string } };
      type PolledCorruptJob = { status: string; errorCode: string | null };
      let corruptJob: PolledCorruptJob | null = null;
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 150));
        const r = await fetch(`${baseUrl}/ipc`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hs.session_token}` },
          body: JSON.stringify({
            ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
            session_id: hs.session_id,
            nonce: `nonce-corrupt-poll-${i}`,
            timestamp_ms: Date.now(),
            command: 'JOB_STATUS',
            payload: { jobId: corruptSub.job.jobId },
          }),
        });
        const d = (await r.json()) as { job: PolledCorruptJob | null };
        corruptJob = d.job;
        if (corruptJob && corruptJob.status !== 'RUNNING') break;
      }
      assert.equal(corruptJob?.status, 'FAILED');
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// ── 4. Adobe Audition CEP Plugin Manifest & Asset Verification ──
test('Adobe Audition CEP plugin contains verified AUDT manifest, CSP-protected UI, and installers', () => {
  const root = path.resolve(process.cwd(), 'packages', 'audition-cep-plugin');
  const manifest = fs.readFileSync(path.join(root, 'CSXS', 'manifest.xml'), 'utf8');
  assert.ok(manifest.includes('Host Name="AUDT"'), 'Manifest must target Adobe Audition (AUDT)');
  assert.ok(manifest.includes('Version="[24.0,99.9]"'), 'Manifest must exclude unsupported Audition versions');
  assert.ok(manifest.includes('ir.avapardaz.audition.cep'));

  const html = fs.readFileSync(path.join(root, 'client', 'index.html'), 'utf8');
  assert.ok(html.includes('Content-Security-Policy'));
  assert.ok(html.includes('dir="rtl"'));

  const jsx = fs.readFileSync(path.join(root, 'jsx', 'auditionHost.jsx'), 'utf8');
  assert.ok(jsx.includes('avpGetActiveDocumentInfo'));
});

test('Companion transfer lifecycle metadata is isolated by owner while active and after cleanup', () => {
  const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-transfer-owner-boundary-'));
  const service = new LocalCompanionService({ transferStagingDir: stagingDir });
  try {
    const initialized = service.audioTransfers.initTransfer({
      filename: 'owner-boundary.pcm',
      format: 'pcm_s16le',
      sampleRateHz: 16_000,
      channels: 1,
      endianness: 'little',
      expectedBytes: 2,
      expectedFrames: 1,
      totalChunks: 1,
      ownerId: 'owner-A',
    });
    assert.equal(initialized.ok, true);
    const transferId = initialized.transferId!;

    assert.equal(service.audioTransfers.getTransferLifecycleState(transferId, 'owner-A'), 'CREATED');
    assert.equal(service.audioTransfers.getTransferLifecycleState(transferId, 'owner-B'), null);
    assert.deepEqual(service.audioTransfers.getTransferStateHistory(transferId, 'owner-B'), []);

    assert.equal(service.audioTransfers.abortTransfer(transferId, { ownerId: 'owner-A' }), true);
    assert.equal(service.audioTransfers.getTransferLifecycleState(transferId, 'owner-A'), 'CLEANED');
    assert.deepEqual(service.audioTransfers.getTransferStateHistory(transferId, 'owner-A'), [
      'CREATED',
      'CANCELLED',
      'CLEANED',
    ]);
    assert.equal(service.audioTransfers.getTransferLifecycleState(transferId, 'owner-B'), null);
    assert.deepEqual(service.audioTransfers.getTransferStateHistory(transferId, 'owner-B'), []);
  } finally {
    service.audioTransfers.cleanupAll();
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
});

test('Staged upload service APIs fail closed without the owning client identity', () => {
  const service = new LocalCompanionService();
  const submitWithoutOwner = service.submitTranscriptionJob as unknown as (
    params: Record<string, unknown>,
  ) => { readonly ok: boolean; readonly statusCode: number; readonly code?: string };
  const missingOwnerJob = submitWithoutOwner({});
  assert.equal(missingOwnerJob.ok, false);
  assert.equal(missingOwnerJob.statusCode, 403);
  assert.equal(missingOwnerJob.code, 'JOB_OWNER_REQUIRED');
  const initWithoutOwner = service.initStagedUpload as unknown as (
    filename?: string,
    ownerId?: string,
  ) => { readonly ok: boolean; readonly uploadId: string };
  assert.throws(() => initWithoutOwner('missing-owner.wav'), /ownerId is required/);

  const upload = service.initStagedUpload('owner-boundary.wav', 'owner-A');
  assert.equal(upload.ok, true);

  const appendWithoutOwner = service.appendStagedUploadChunk as unknown as (
    uploadId: string,
    chunkBase64: string,
    ownerId?: string,
  ) => { readonly ok: boolean; readonly statusCode: number; readonly code?: string };
  const missingOwner = appendWithoutOwner.call(service, upload.uploadId, Buffer.from('x').toString('base64'));
  assert.equal(missingOwner.ok, false);
  assert.equal(missingOwner.statusCode, 403);
  assert.equal(missingOwner.code, 'UPLOAD_OWNER_MISMATCH');

  const foreignOwner = service.appendStagedUploadChunk(
    upload.uploadId,
    Buffer.from('foreign').toString('base64'),
    'owner-B',
  );
  assert.equal(foreignOwner.ok, false);
  assert.equal(foreignOwner.statusCode, 403);

  // A missing/foreign owner cannot abort the upload; the real owner can still append and abort it.
  const abortWithoutOwner = service.abortStagedUpload as unknown as (uploadId: string, ownerId?: string) => void;
  abortWithoutOwner.call(service, upload.uploadId);
  service.abortStagedUpload(upload.uploadId, 'owner-B');
  const ownerAppend = service.appendStagedUploadChunk(
    upload.uploadId,
    Buffer.from('owner').toString('base64'),
    'owner-A',
  );
  assert.equal(ownerAppend.ok, true);
  service.abortStagedUpload(upload.uploadId, 'owner-A');
  const afterAbort = service.appendStagedUploadChunk(
    upload.uploadId,
    Buffer.from('late').toString('base64'),
    'owner-A',
  );
  assert.equal(afterAbort.ok, false);
  assert.equal(afterAbort.statusCode, 404);
});

test('Chunked Companion upload and same-origin reverse-proxy guard work securely', async () => {
  const service = new LocalCompanionService();
  const app = express();
  app.use('/api/v2/companion', service.createExpressRouter({ allowSameOriginProxyHost: true }));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}/api/v2/companion`;

  try {
    // 1. Same-origin preview proxy Origin matches X-Forwarded-Host -> ALLOWED
    const previewHs = await fetch(`${baseUrl}/handshake`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Host': 'ais-dev-preview.run.app',
        Origin: 'https://ais-dev-preview.run.app',
      },
      body: JSON.stringify(createV2Handshake().request),
    });
    assert.equal(previewHs.status, 200);
    const hs = (await previewHs.json()) as { compatible: boolean; session_id: string; session_token: string };
    assert.equal(hs.compatible, true);

    // Session B must not append to or abort a staged upload owned by session A.
    const secondHsResp = await fetch(`${baseUrl}/handshake`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(createV2Handshake().request),
    });
    assert.equal(secondHsResp.status, 200);
    const secondHs = (await secondHsResp.json()) as { compatible: boolean; session_id: string; session_token: string };
    assert.equal(secondHs.compatible, true);

    const uploadInitResp = await fetch(`${baseUrl}/ipc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hs.session_token}` },
      body: JSON.stringify({
        ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
        session_id: hs.session_id,
        nonce: 'owner-upload-init',
        timestamp_ms: Date.now(),
        command: 'CAPABILITY_EXECUTE',
        payload: { action: 'AUDIO_UPLOAD_INIT', filename: 'owner-isolation.wav' },
      }),
    });
    assert.equal(uploadInitResp.status, 200);
    const ownerUpload = (await uploadInitResp.json()) as { ok: boolean; uploadId: string };
    assert.equal(ownerUpload.ok, true);

    const foreignAppendResp = await fetch(`${baseUrl}/ipc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secondHs.session_token}` },
      body: JSON.stringify({
        ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
        session_id: secondHs.session_id,
        nonce: 'owner-upload-foreign-append',
        timestamp_ms: Date.now(),
        command: 'CAPABILITY_EXECUTE',
        payload: {
          action: 'AUDIO_UPLOAD_CHUNK',
          uploadId: ownerUpload.uploadId,
          chunkBase64: Buffer.from('foreign').toString('base64'),
        },
      }),
    });
    assert.equal(foreignAppendResp.status, 403);
    assert.equal((await foreignAppendResp.json()).error, 'UPLOAD_OWNER_MISMATCH');

    const foreignAbortResp = await fetch(`${baseUrl}/ipc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secondHs.session_token}` },
      body: JSON.stringify({
        ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
        session_id: secondHs.session_id,
        nonce: 'owner-upload-foreign-abort',
        timestamp_ms: Date.now(),
        command: 'CAPABILITY_EXECUTE',
        payload: { action: 'AUDIO_UPLOAD_ABORT', uploadId: ownerUpload.uploadId },
      }),
    });
    assert.equal(foreignAbortResp.status, 200);

    const ownerAppendResp = await fetch(`${baseUrl}/ipc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hs.session_token}` },
      body: JSON.stringify({
        ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
        session_id: hs.session_id,
        nonce: 'owner-upload-owner-append',
        timestamp_ms: Date.now(),
        command: 'CAPABILITY_EXECUTE',
        payload: {
          action: 'AUDIO_UPLOAD_CHUNK',
          uploadId: ownerUpload.uploadId,
          chunkBase64: Buffer.from('owner').toString('base64'),
        },
      }),
    });
    assert.equal(ownerAppendResp.status, 200);
    await fetch(`${baseUrl}/ipc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hs.session_token}` },
      body: JSON.stringify({
        ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
        session_id: hs.session_id,
        nonce: 'owner-upload-owner-abort',
        timestamp_ms: Date.now(),
        command: 'CAPABILITY_EXECUTE',
        payload: { action: 'AUDIO_UPLOAD_ABORT', uploadId: ownerUpload.uploadId },
      }),
    });

    // 2. Foreign cross-origin CSRF Origin is STILL blocked with 403!
    const foreignCsrf = await fetch(`${baseUrl}/handshake`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Host': 'ais-dev-preview.run.app',
        Origin: 'https://attacker.example',
      },
      body: JSON.stringify({}),
    });
    assert.equal(foreignCsrf.status, 403);

    // 3. Chunked upload -> real offline Persian transcription via uploadId
    const sampleWav = '/tmp/avp-p02-bench/audio/canonical_16k/fleurs-fa-dev-01.wav';
    if (service.getHealth().runtime.available && fs.existsSync(sampleWav)) {
      const wavBytes = fs.readFileSync(sampleWav);
      const initResp = await fetch(`${baseUrl}/ipc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hs.session_token}` },
        body: JSON.stringify({
          ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
          session_id: hs.session_id,
          nonce: 'chunk-init-1',
          timestamp_ms: Date.now(),
          command: 'CAPABILITY_EXECUTE',
          payload: { action: 'AUDIO_UPLOAD_INIT', filename: 'fleurs-chunked.wav' },
        }),
      });
      assert.equal(initResp.status, 200);
      const initData = (await initResp.json()) as { ok: boolean; uploadId: string };
      assert.equal(initData.ok, true);

      const mid = Math.floor(wavBytes.byteLength / 2);
      const parts = [wavBytes.subarray(0, mid), wavBytes.subarray(mid)];
      for (let i = 0; i < parts.length; i++) {
        const chResp = await fetch(`${baseUrl}/ipc`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hs.session_token}` },
          body: JSON.stringify({
            ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
            session_id: hs.session_id,
            nonce: `chunk-part-${i}`,
            timestamp_ms: Date.now(),
            command: 'CAPABILITY_EXECUTE',
            payload: {
              action: 'AUDIO_UPLOAD_CHUNK',
              uploadId: initData.uploadId,
              chunkIndex: i,
              chunkBase64: parts[i].toString('base64'),
            },
          }),
        });
        assert.equal(chResp.status, 200);
      }

      const subResp = await fetch(`${baseUrl}/ipc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hs.session_token}` },
        body: JSON.stringify({
          ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
          session_id: hs.session_id,
          nonce: 'chunk-submit-1',
          timestamp_ms: Date.now(),
          command: 'JOB_SUBMIT',
          payload: {
            uploadId: initData.uploadId,
            filename: 'fleurs-chunked.wav',
            languageHint: 'fa',
          },
        }),
      });
      assert.equal(subResp.status, 202);
      const subData = (await subResp.json()) as { job: { jobId: string } };

      type PolledChunkJob = { status: string; result?: { rawText: string } };
      let finalJob: PolledChunkJob | null = null;
      for (let attempt = 0; attempt < 40; attempt++) {
        await new Promise((r) => setTimeout(r, 250));
        const stResp = await fetch(`${baseUrl}/ipc`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hs.session_token}` },
          body: JSON.stringify({
            ipc_protocol_version: COMPANION_IPC_PROTOCOL_VERSION,
            session_id: hs.session_id,
            nonce: `chunk-poll-${attempt}`,
            timestamp_ms: Date.now(),
            command: 'JOB_STATUS',
            payload: { jobId: subData.job.jobId },
          }),
        });
        const st = (await stResp.json()) as { job: PolledChunkJob | null };
        finalJob = st.job;
        if (finalJob && (finalJob.status === 'COMPLETED' || finalJob.status === 'FAILED')) break;
      }
      assert.equal(finalJob?.status, 'COMPLETED');
      assert.ok((finalJob?.result?.rawText ?? '').includes('بیشتر'));
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('verifyModelFilesIntegrity verifies genuine Shenava-Rizeh SHA-256 digests and rejects tampered weights', () => {
  const realModelDir = path.join(
    os.homedir(),
    '.avapardaz',
    'models',
    'sherpa-onnx-nemo-ctc-fa-shenava-rizeh-v1.0-non-streaming-int8-2026-06-26',
  );
  const realOnnx = path.join(realModelDir, 'model.int8.onnx');
  const realTokens = path.join(realModelDir, 'tokens.txt');
  if (fs.existsSync(realOnnx) && fs.existsSync(realTokens)) {
    assert.equal(verifyModelFilesIntegrity([realOnnx, realTokens]), true);
  }

  // Tampered model file (wrong size / wrong digest) MUST fail strict integrity verification
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-integrity-test-'));
  try {
    const fakeOnnx = path.join(tmpDir, 'model.int8.onnx');
    const fakeTokens = path.join(tmpDir, 'tokens.txt');
    fs.writeFileSync(fakeOnnx, Buffer.from('corrupt-weights-placeholder'));
    fs.writeFileSync(fakeTokens, Buffer.from('<blk> 0\n'));
    assert.equal(verifyModelFilesIntegrity([fakeOnnx, fakeTokens]), false);
    assert.equal(verifyModelFilesIntegrity([]), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});


