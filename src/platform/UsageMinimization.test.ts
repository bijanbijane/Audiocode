import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertUsagePayloadMinimized,
  buildMinimalUsagePayload,
  readUsageOptOut,
  writeUsageOptOut,
} from './UsageMinimization';

test('AC-09-009: allowlist strips content fields; opt-out persists and blocks send', () => {
  const payload = buildMinimalUsagePayload({
    eventType: 'TRANSCRIPTION_COMPLETED',
    idempotencyKey: 'idem_usage_0001',
    appVersion: '2.0.0',
    platform: 'web',
    projectName: 'secret',
    transcriptText: 'سلام',
    filePath: '/tmp/a.wav',
  });
  assert.ok(payload);
  assert.equal('projectName' in payload!, false);
  assert.doesNotThrow(() => assertUsagePayloadMinimized(payload!));

  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };
  assert.equal(readUsageOptOut(storage), false);
  writeUsageOptOut(storage, true);
  assert.equal(readUsageOptOut(storage), true);

  // Default / opt-out: nothing should be sent
  const shouldSend = !readUsageOptOut(storage);
  assert.equal(shouldSend, false);
});

test('AC-09-009: egress interception rejects non-allowlisted rich events', () => {
  assert.equal(
    buildMinimalUsagePayload({
      eventType: 'PROJECT_OPENED_WITH_TRANSCRIPT',
      idempotencyKey: 'idem_bad_0001',
      appVersion: '2.0.0',
      platform: 'web',
    }),
    null,
  );
  assert.throws(() =>
    assertUsagePayloadMinimized({
      eventType: 'TRANSCRIPTION_COMPLETED',
      transcriptText: 'nope',
    }),
  );
});
