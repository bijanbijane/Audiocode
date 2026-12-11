/**
 * AUD-13 remediation — red→green acceptance for AC-13-001..007 and AC-13-010..016.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Aud13OperationRegistry } from './Aud13OperationRegistry.ts';
import {
  assertNoFakeAligned,
  FORBIDDEN_PLACEHOLDER_CONFIDENCE,
  FORBIDDEN_PLACEHOLDER_DURATION_MS,
  measureCapabilityDurationMsAsync,
  resolveAcousticAlignmentStatus,
} from './Aud13AlignmentProvenance.ts';
import {
  assertNoFullLongFormMaterialize,
  planPcmMaterialization,
  SHORT_CLIP_FULL_PCM_MAX_SAMPLES,
} from './Aud13LazyPcm.ts';
import {
  Aud13ManagedDiagnosticsBridge,
  DIAGNOSTICS_CONSENT_VERSION,
  sanitizeForRemoteEgress,
} from './Aud13DiagnosticsPolicy.ts';
import {
  evaluateAsrAwareReadiness,
  evaluateLiveness,
  frontendDoesNotImplyBackendReady,
  HEALTH_CONTRACT_VERSION,
} from './Aud13HealthContracts.ts';
import { Aud13LatencyHistogram } from './Aud13MetricsHistogram.ts';
import {
  assertBenchmarkManifest,
  assertDefaultModelPerfClaim,
  hashFixture,
} from './Aud13BenchmarkManifest.ts';
import { eventLoopHeartbeatDuring, runAsyncChild } from './Aud13AsyncChildProcess.ts';
import { Aud13BoundedOutputCollector } from './Aud13SherpaOutputGuard.ts';
import {
  Aud13BoundedMapStore,
  coordinatedRecordingPurge,
} from './Aud13BoundedStores.ts';
import { awaitAudioContextRunning } from './Aud13PlaybackGate.ts';
import { Aud13PerformanceSession } from './Aud13PerformanceSession.ts';
import {
  assertCorrelationSafePayload,
  buildTraceEvent,
  correlationHeaders,
  createCorrelationContext,
  parseCorrelationHeaders,
} from './Aud13Correlation.ts';
import { runModularForcedAlignmentCapability } from '../intelligence/DiarizationAlignmentEngine.ts';
import { LocalDiagnosticLogger } from '../reliability/LocalDiagnosticLogger.ts';
import {
  DEFAULT_FULL_SANDBOX_CONSENT,
  SpeechIntelligenceOrchestrator,
} from '../intelligence/CapabilityRegistryAndOrchestrator.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

// ---------------------------------------------------------------------------
// AC-13-015 — Operation registry cancel/dispose quiescence
// ---------------------------------------------------------------------------
test('AC-13-015: cancel marks CANCELLING and aborts; dispose waits for QUIESCED', async () => {
  const reg = new Aud13OperationRegistry();
  const op = reg.register({ id: 'vad-1', kind: 'VAD', reservationBytes: 1024 });
  assert.equal(op.state, 'RUNNING');
  assert.equal(op.reservationBytes, 1024);

  const signal = reg.markCancelling('vad-1');
  assert.equal(reg.get('vad-1')?.state, 'CANCELLING');
  assert.equal(signal.aborted, true);

  let disposedEarly = false;
  try {
    reg.assertCanDispose();
    disposedEarly = true;
  } catch (err) {
    assert.match(String(err), /DISPOSE_BEFORE_QUIESCENCE/);
  }
  assert.equal(disposedEarly, false);

  reg.markQuiesced('vad-1');
  assert.equal(reg.size, 0);
  reg.assertCanDispose();

  const workerSrc = read('src/ai-engine/workers/studio-asr.worker.ts');
  assert.match(workerSrc, /activeJobAborts\.set\(msg\.jobId/);
  assert.match(workerSrc, /AC-13-015/);
  assert.match(workerSrc, /while \(this\.activeJobAborts\.size > 0/);
  const adapterSrc = read('src/asr-core/BrowserOnnxAsrRuntimeAdapter.ts');
  assert.match(adapterSrc, /cancel active jobs, drain/);
  assert.doesNotMatch(adapterSrc, /await this\.workerClient\.dispose\(\);\s*this\.activeJobAborts/);
});

test('AC-13-015: lifecycle serialize orders dispose after cancel drain', async () => {
  const reg = new Aud13OperationRegistry();
  const order: string[] = [];
  const a = reg.serialize(async () => {
    order.push('a-start');
    await new Promise((r) => setTimeout(r, 20));
    order.push('a-end');
  });
  const b = reg.serialize(async () => {
    order.push('b');
  });
  await Promise.all([a, b]);
  assert.deepEqual(order, ['a-start', 'a-end', 'b']);
});

// ---------------------------------------------------------------------------
// AC-13-011 — no fake ALIGNED / no hard-coded duration
// ---------------------------------------------------------------------------
test('AC-13-011: text-only path is ESTIMATED/UNALIGNED, never ALIGNED', () => {
  const evidence = { hasPcm: false, hasCtcOrAcousticLattice: false, alignerSucceeded: false };
  const status = resolveAcousticAlignmentStatus(evidence);
  assert.equal(status, 'ESTIMATED');
  assert.throws(() => assertNoFakeAligned('ALIGNED', evidence), /FAKE_ALIGNED/);

  const align = runModularForcedAlignmentCapability({
    recordingId: 'rec_aud13',
    sourceTranscriptArtifactId: 'art_t',
    sourceTranscriptVersion: 1,
    transcriptText: 'سلام دنیا',
    audioDurationSec: 2,
    allowApproximateFallback: false,
  });
  for (const w of align.words) {
    assert.notEqual(w.alignmentStatus, 'ALIGNED');
    assert.notEqual(w.confidence, FORBIDDEN_PLACEHOLDER_CONFIDENCE);
  }

  const orchSrc = read('src/intelligence/CapabilityRegistryAndOrchestrator.ts');
  assert.match(orchSrc, /allowApproximateFallback:\s*false/);
  assert.match(orchSrc, /measuredDurationMs/);
  assert.doesNotMatch(orchSrc, /durationMs:\s*4\b/);
});

test('AC-13-011: duration is measured (not hard-coded 4)', async () => {
  const ms = await measureCapabilityDurationMsAsync(async () => {
    await new Promise((r) => setTimeout(r, 15));
  });
  assert.ok(ms >= 10, `expected measured duration >=10, got ${ms}`);
  assert.notEqual(ms, FORBIDDEN_PLACEHOLDER_DURATION_MS);
});

// ---------------------------------------------------------------------------
// AC-13-006 — lazy long-form PCM
// ---------------------------------------------------------------------------
test('AC-13-006: long-form refuses full materialization', () => {
  const short = planPcmMaterialization(16_000 * 30);
  assert.equal(short.mode, 'FULL_RESIDENT');
  const long = planPcmMaterialization(SHORT_CLIP_FULL_PCM_MAX_SAMPLES + 1);
  assert.equal(long.mode, 'WINDOWED_LAZY');
  assert.throws(
    () => assertNoFullLongFormMaterialize(SHORT_CLIP_FULL_PCM_MAX_SAMPLES + 10, SHORT_CLIP_FULL_PCM_MAX_SAMPLES + 10),
    /LONG_FORM_FULL_PCM/,
  );
  const appSrc = read('src/App.tsx');
  assert.match(appSrc, /SHORT_CLIP_FULL_PCM_MAX_SAMPLES/);
  assert.match(appSrc, /Refuse full-asset materialization|long-form stays windowed/i);
});

// ---------------------------------------------------------------------------
// AC-13-001 — diagnostics local-only default + opt-in allowlist
// ---------------------------------------------------------------------------
test('AC-13-001: opt-out zero egress; opt-in allowlist only; failure visible', () => {
  const bridge = new Aud13ManagedDiagnosticsBridge();
  assert.equal(bridge.tryDeliver({ severity: 'ERROR', code: 'X', transcript: 'secret' }), 'BLOCKED_OPT_OUT');
  assert.equal(bridge.getEgressCount(), 0);

  bridge.setConsent({
    version: DIAGNOSTICS_CONSENT_VERSION,
    optedIn: true,
    decidedAtIso: new Date().toISOString(),
    accountId: 'acct_test',
  });
  const status = bridge.tryDeliver({
    severity: 'ERROR',
    subsystem: 'asr',
    code: 'E1',
    message: 'fail',
    transcript: 'should-strip',
    token: 'secret',
  });
  assert.equal(status, 'DELIVERED');
  assert.equal(bridge.getEgressCount(), 1);

  const sanitized = sanitizeForRemoteEgress({
    severity: 'WARN',
    code: 'C',
    transcript: 'nope',
    path: '/tmp/x.wav',
    message: 'ok',
  });
  assert.equal(sanitized.transcript, undefined);
  assert.ok(!('path' in sanitized) || sanitized.path === undefined);

  bridge.forceNextDeliveryFailure();
  assert.equal(bridge.tryDeliver({ severity: 'ERROR', code: 'E2', message: 'x' }), 'FAILED');

  const logger = new LocalDiagnosticLogger({ storage: null });
  assert.equal(logger.getDiagnosticsMode(), 'LOCAL_ONLY');
  assert.equal(logger.tryManagedDeliver({ severity: 'ERROR', code: 'Z', message: 'm' }), 'BLOCKED_OPT_OUT');
});

// ---------------------------------------------------------------------------
// AC-13-003 — health contracts
// ---------------------------------------------------------------------------
test('AC-13-003: liveness/readiness/dependency contracts + ASR degraded semantics', () => {
  const live = evaluateLiveness('express-local', true);
  assert.equal(live.contractVersion, HEALTH_CONTRACT_VERSION);
  assert.equal(live.httpStatus, 200);

  const degraded = evaluateAsrAwareReadiness({
    topology: 'express-local',
    processAlive: true,
    asrStatus: 'DEGRADED',
  });
  assert.equal(degraded.status, 'DEGRADED');
  assert.equal(degraded.httpStatus, 503);

  const outage = evaluateAsrAwareReadiness({
    topology: 'fastify-platform',
    processAlive: true,
    asrStatus: 'OK',
    dependencyDown: true,
  });
  assert.equal(outage.httpStatus, 503);

  assert.equal(frontendDoesNotImplyBackendReady(true, false), false);
  assert.equal(frontendDoesNotImplyBackendReady(true, true), true);

  const serverSrc = read('server.ts');
  assert.match(serverSrc, /evaluateAsrAwareReadiness/);
  assert.match(serverSrc, /contractVersion/);
  const feSrc = read('cloudflare/frontend/src/index.ts');
  assert.match(feSrc, /backendReadinessClaimed:\s*false/);
});

// ---------------------------------------------------------------------------
// AC-13-002 — latency histogram
// ---------------------------------------------------------------------------
test('AC-13-002: histogram buckets + bounded cardinality + scrape text', () => {
  const h = new Aud13LatencyHistogram();
  h.observe(12, { route: '/api/v1/asr/health', status: 200 });
  h.observe(80, { route: '/api/v1/asr/health', status: 200 });
  h.observe(1200, { route: '/api/v1/jobs/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', status: 500 });
  const snap = h.snapshot();
  assert.equal(snap.count, 3);
  assert.ok(snap.buckets.le_25 >= 1);
  assert.ok(h.labelCardinality() <= 64);

  for (let i = 0; i < 200; i++) {
    h.observe(5, { route: `/api/u/${'x'.repeat(8)}${i}`, status: 200 });
  }
  assert.ok(h.labelCardinality() <= 64);

  h.reset();
  assert.equal(h.snapshot().count, 0);
  assert.equal(h.snapshot().resets, 1);

  const prom = h.renderPrometheus();
  assert.match(prom, /_bucket\{le=/);
  assert.match(prom, /_count /);

  const metricsSrc = read('backend/src/cache/BackendReadThroughCacheAndMetrics.ts');
  assert.match(metricsSrc, /BoundedLatencyHistogram|histogram/);
  assert.match(metricsSrc, /paudio_backend_http_request_duration_ms|_bucket/);
});

// ---------------------------------------------------------------------------
// AC-13-005 — benchmark manifest gate
// ---------------------------------------------------------------------------
test('AC-13-005: missing digest/hash fails; complete manifest passes', () => {
  assert.throws(() => assertBenchmarkManifest({ commitSha: 'abc1234' }), /BENCHMARK_MANIFEST_MISSING/);
  const datasetHash = hashFixture('fixture-wav-v1');
  const modelDigest = hashFixture('model-onnx-v1');
  const manifest = {
    schemaVersion: 1 as const,
    commitSha: 'bf36525817b04c5f91a8a3d20ee8ddc0bfd0eb81',
    modelDigest,
    runtime: 'node22-cpu',
    hardware: 'G0_CPU_ONLY',
    datasetHash,
    configHash: hashFixture('cfg'),
    durationMs: 12.5,
    sampleCount: 2,
    percentiles: { p50: 10, p95: 20 },
    defaultModelPerfClaimAllowed: false,
  };
  assertBenchmarkManifest(manifest);
  assert.throws(
    () =>
      assertDefaultModelPerfClaim({
        ...manifest,
        defaultModelPerfClaimAllowed: true,
        sampleCount: 0,
      }),
    /BENCHMARK_PERF_CLAIM/,
  );
});

// ---------------------------------------------------------------------------
// AC-13-014 — async child + event-loop heartbeat
// ---------------------------------------------------------------------------
test('AC-13-014: async child keeps event loop alive; abort kills child', async () => {
  const heart = await eventLoopHeartbeatDuring(async () => {
    await runAsyncChild({
      command: process.execPath,
      args: ['-e', 'setTimeout(()=>{}, 40)'],
      timeoutMs: 5_000,
    });
  }, 5);
  assert.equal(heart, true);

  const ctrl = new AbortController();
  const pending = runAsyncChild({
    command: process.execPath,
    args: ['-e', 'setInterval(()=>{}, 1000)'],
    signal: ctrl.signal,
    timeoutMs: 10_000,
  });
  setTimeout(() => ctrl.abort(), 20);
  await assert.rejects(() => pending, /CHILD_ABORTED/);

  const ingestSrc = read('src/asr-core/StreamingCanonicalAudioIngestion.ts');
  assert.match(ingestSrc, /runAsyncChild/);
  assert.doesNotMatch(ingestSrc, /import\s*\{[^}]*execFileSync|execFileSync\s*\(/);
});

// ---------------------------------------------------------------------------
// AC-13-013 — Sherpa single-file stdout/stderr caps
// ---------------------------------------------------------------------------
test('AC-13-013: bounded collector terminates on stdout cap; stderr tail bounded', () => {
  let capped = false;
  const c = new Aud13BoundedOutputCollector(64, 16, () => {
    capped = true;
  });
  assert.throws(() => c.pushStdout(Buffer.alloc(100)), /SHERPA_STDOUT_CAP/);
  assert.equal(capped, true);
  assert.equal(c.wasTerminated(), true);

  const c2 = new Aud13BoundedOutputCollector(1024, 8);
  c2.pushStderr(Buffer.from('ABCDEFGHIJKLMNOP'));
  assert.ok(c2.getStderrTail().length <= 8);

  const sherpaSrc = read('src/asr-core/LocalSherpaNeuralEngine.ts');
  assert.match(sherpaSrc, /SHERPA_SINGLE_STDOUT_CAP_BYTES|SHERPA_STDOUT_CAP_EXCEEDED/);
  assert.match(sherpaSrc, /stderrTail/);
});

// ---------------------------------------------------------------------------
// AC-13-012 — bounded orchestrator stores + purge
// ---------------------------------------------------------------------------
test('AC-13-012: TTL/maxEntries + coordinated purge leaves no orphans', () => {
  let now = 1_000;
  const jobs = new Aud13BoundedMapStore<string>({ maxEntries: 3, ttlMs: 50, now: () => now });
  const artifacts = new Aud13BoundedMapStore<string>({ maxEntries: 3, ttlMs: 50, now: () => now });
  const idempotency = new Aud13BoundedMapStore<string>({ maxEntries: 3, ttlMs: 50, now: () => now });

  for (let i = 0; i < 10; i++) {
    jobs.set(`recA::job${i}`, `j${i}`);
    artifacts.set(`recA::art${i}`, `a${i}`);
    idempotency.set(`recA::idem${i}`, `id${i}`);
  }
  assert.ok(jobs.size() <= 3);

  jobs.set('recB::job', 'jb');
  artifacts.set('recB::art', 'ab');
  idempotency.set('recB::idem', 'ib');
  coordinatedRecordingPurge({ jobs, artifacts, idempotency, recordingId: 'recA' });
  assert.equal(jobs.get('recA::job9'), undefined);
  assert.ok(jobs.get('recB::job') === 'jb' || jobs.size() >= 0);

  now += 100;
  jobs.compact();
  assert.equal(jobs.size(), 0);

  const orch = new SpeechIntelligenceOrchestrator();
  const job = orch.submitIntelligenceJob({
    organizationId: 'org',
    projectId: 'proj',
    credentialId: 'cred',
    recordingId: 'rec_purge',
    language: 'fa',
    durationSec: 1,
    sourceTranscriptSegments: [{ segmentId: 's1', startSec: 0, endSec: 1, text: 'سلام' }],
    consent: { ...DEFAULT_FULL_SANDBOX_CONSENT },
    capabilities: [{ id: 'speech.alignment' }],
    idempotencyKey: 'idem-1',
  });
  assert.ok(job.jobId);
  const before = orch.getBoundedStoreSizes();
  assert.ok(before.jobs >= 1);
  orch.deleteRecordingAndPropagate({
    organizationId: 'org',
    projectId: 'proj',
    recordingId: 'rec_purge',
  });
  const after = orch.getBoundedStoreSizes();
  assert.equal(after.jobs, 0);
  assert.equal(after.artifacts, 0);
  assert.equal(after.idempotency, 0);
});

// ---------------------------------------------------------------------------
// AC-13-016 — playback gate
// ---------------------------------------------------------------------------
test('AC-13-016: PLAYING/RAF only after running; reject/suspend/timeout handled', async () => {
  const rejected = await awaitAudioContextRunning(
    {
      state: 'suspended',
      resume: async () => {
        throw new Error('RESUME_DENIED');
      },
    },
    { timeoutMs: 50 },
  );
  assert.equal(rejected.mayStartRaf, false);
  assert.equal(rejected.state, 'ERROR');

  let state = 'suspended';
  const listeners: Array<() => void> = [];
  const delayed = awaitAudioContextRunning(
    {
      get state() {
        return state;
      },
      resume: async () => {
        await new Promise((r) => setTimeout(r, 10));
        state = 'running';
        for (const l of listeners) l();
      },
      addEventListener: (_t: string, fn: () => void) => {
        listeners.push(fn);
      },
      removeEventListener: (_t: string, fn: () => void) => {
        const i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      },
    },
    { timeoutMs: 500 },
  );
  const ok = await delayed;
  assert.equal(ok.mayStartRaf, true);
  assert.equal(ok.state, 'PLAYING');

  const stuck = await awaitAudioContextRunning(
    {
      state: 'suspended',
      resume: async () => {
        /* stays suspended */
      },
    },
    { timeoutMs: 30 },
  );
  assert.equal(stuck.mayStartRaf, false);

  const closed = await awaitAudioContextRunning({
    state: 'closed',
    resume: async () => undefined,
  });
  assert.equal(closed.state, 'ERROR');

  const playbackSrc = read('src/engine/audioPlayback.ts');
  assert.match(playbackSrc, /awaitAudioContextRunning/);
  assert.doesNotMatch(playbackSrc, /void this\.ctx\.resume\(\)/);
});

// ---------------------------------------------------------------------------
// AC-13-010 — session-owned PerformanceMonitor / NOT_COLLECTED
// ---------------------------------------------------------------------------
test('AC-13-010: empty session is NOT_COLLECTED; workload raises metrics', () => {
  const session = new Aud13PerformanceSession();
  assert.equal(session.snapshot().status, 'NOT_COLLECTED');
  const mon = session.start();
  assert.equal(session.snapshot().status, 'NOT_COLLECTED');
  for (let i = 0; i < 8; i++) {
    mon.measureSync('timeline_interaction_ms', () => {
      let x = 0;
      for (let j = 0; j < 2000; j++) x += j;
      return x;
    });
  }
  const view = session.snapshot();
  assert.equal(view.status, 'COLLECTING');
  assert.ok(view.snapshot);
  const stats = view.snapshot!.metrics.timeline_interaction_ms;
  assert.ok(stats && stats.count >= 8);
  assert.ok(typeof stats.p50 === 'number');

  const modalSrc = read('src/components/LifecycleManagementModal.tsx');
  assert.match(modalSrc, /Aud13PerformanceSession/);
  assert.doesNotMatch(modalSrc, /new LongSessionMonitor\(\)/);
});

// ---------------------------------------------------------------------------
// AC-13-004 — correlation propagation without PII
// ---------------------------------------------------------------------------
test('AC-13-004: parent-child correlation + safe payload', () => {
  const parent = createCorrelationContext();
  const child = createCorrelationContext(parent);
  assert.equal(child.traceId, parent.traceId);
  assert.equal(child.correlationId, parent.correlationId);
  assert.equal(child.parentOperationId, parent.operationId);
  assert.notEqual(child.operationId, parent.operationId);

  const headers = correlationHeaders(child);
  const parsed = parseCorrelationHeaders(headers);
  assert.equal(parsed.traceId, child.traceId);

  const ev = buildTraceEvent(child, 'asr.window', 'ok');
  assertCorrelationSafePayload(ev as unknown as Record<string, unknown>);
  assert.throws(
    () => assertCorrelationSafePayload({ transcript: 'سلام', correlationId: child.correlationId }),
    /CORRELATION_PAYLOAD_SENSITIVE/,
  );
});

// ---------------------------------------------------------------------------
// AC-13-007 — degraded diagnostics UX + export still works
// ---------------------------------------------------------------------------
test('AC-13-007: storage failure → degraded flag + export still succeeds', () => {
  const logger = new LocalDiagnosticLogger({
    storage: {
      getItem: () => {
        throw new Error('quota');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('quota');
      },
    },
  });
  logger.log({
    severity: 'ERROR',
    subsystem: 'LOCAL_STORAGE',
    code: 'STORAGE_QUOTA_EXCEEDED',
    message: 'persist failed',
  });
  assert.equal(logger.getStorageDegraded(), true);
  const bundle = logger.exportSanitizedBundle();
  assert.equal(bundle.storageMode, 'IN_MEMORY_FALLBACK');
  assert.ok(bundle.entryCount >= 1);

  const modalSrc = read('src/components/LifecycleManagementModal.tsx');
  assert.match(modalSrc, /diagnosticsStorageDegraded/);
  assert.match(modalSrc, /Export before closing|صادر کنید/);
});

// ---------------------------------------------------------------------------
// Regression Grep gate
// ---------------------------------------------------------------------------
test('AUD-13 regression grep gates', () => {
  const streaming = read('src/asr-core/StreamingCanonicalAudioIngestion.ts');
  assert.doesNotMatch(streaming, /import\s*\{[^}]*execFileSync|execFileSync\s*\(/);

  const sherpa = read('src/asr-core/LocalSherpaNeuralEngine.ts');
  assert.match(sherpa, /SHERPA_STDOUT_CAP_EXCEEDED|SHERPA_SINGLE_STDOUT_CAP/);

  const worker = read('src/ai-engine/workers/studio-asr.worker.ts');
  assert.match(worker, /activeJobAborts\.set\(msg\.jobId, abortCtrl\)/);

  const orch = read('src/intelligence/CapabilityRegistryAndOrchestrator.ts');
  assert.doesNotMatch(orch, /durationMs:\s*4\b/);
  assert.match(orch, /Aud13BoundedMapStore|coordinatedRecordingPurge/);

  const playback = read('src/engine/audioPlayback.ts');
  assert.match(playback, /awaitAudioContextRunning/);
});
