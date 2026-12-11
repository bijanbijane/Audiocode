import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DataPlaneIdempotencyStore } from './DataPlaneIdempotencyStore';

test('AC-06-007: reserve before decode; concurrent duplicate → single reservation; mismatch → 409', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idemp-'));
  const store = new DataPlaneIdempotencyStore(dir);
  const key = 'org::POST:/v1/audio/transcriptions::k1';

  const a = store.reserveBeforeDecode({ scopedKey: key, optionsHash: 'optA' });
  assert.equal(a.outcome, 'RESERVED');
  const b = store.reserveBeforeDecode({ scopedKey: key, optionsHash: 'optA' });
  assert.equal(b.outcome, 'BUSY');
  const c = store.reserveBeforeDecode({ scopedKey: key, optionsHash: 'optB' });
  assert.equal(c.outcome, 'CONFLICT');

  store.complete(key, {
    payloadHash: 'payloadA',
    httpStatus: 200,
    responseBody: { ok: true },
  });
  const replay = store.reserveBeforeDecode({ scopedKey: key, optionsHash: 'optA' });
  assert.equal(replay.outcome, 'REPLAY');
  if (replay.outcome === 'REPLAY') {
    assert.deepEqual(replay.record.responseBody, { ok: true });
  }
});

test('AC-06-007: IN_PROGRESS survives restart from durable journal', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idemp-'));
  const store = new DataPlaneIdempotencyStore(dir);
  const key = 'org::k2';
  const reserved = store.reserveBeforeDecode({ scopedKey: key, optionsHash: 'o' });
  assert.equal(reserved.outcome, 'RESERVED');
  store.simulateRestart();
  const after = store.get(key);
  assert.ok(after);
  assert.equal(after.state, 'IN_PROGRESS');
  const conflict = store.reserveBeforeDecode({ scopedKey: key, optionsHash: 'o' });
  assert.equal(conflict.outcome, 'BUSY');
});
