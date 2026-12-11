import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  JOB_STATES,
  MAX_RECONNECT_ATTEMPTS,
  createInitialJobLifecycle,
  computeBackoffMs,
  reduceJobLifecycle,
} = require('./cepJobLifecycle.js');

test('AUDIT-002: poll transport error keeps job id and keeps Start disabled', () => {
  let life = createInitialJobLifecycle();
  life = reduceJobLifecycle(life, { type: 'JOB_STARTED', jobId: 'job-1' });
  assert.equal(life.state, JOB_STATES.POLLING);
  assert.equal(life.activeJobId, 'job-1');
  assert.equal(life.startDisabled, true);
  assert.equal(life.cancelDisabled, false);

  life = reduceJobLifecycle(life, { type: 'POLL_TRANSPORT_ERROR' });
  assert.equal(life.state, JOB_STATES.CONNECTION_LOST);
  assert.equal(life.activeJobId, 'job-1');
  assert.equal(life.startDisabled, true);
  assert.equal(life.cancelDisabled, false);
  assert.equal(life.retryVisible, true);
  assert.equal(life.clearJobId, false);
});

test('AUDIT-002: reconnect success resumes polling without clearing job', () => {
  let life = reduceJobLifecycle(createInitialJobLifecycle(), {
    type: 'JOB_STARTED',
    jobId: 'job-2',
  });
  life = reduceJobLifecycle(life, { type: 'POLL_TRANSPORT_ERROR' });
  life = reduceJobLifecycle(life, { type: 'RECONNECT_STARTED' });
  assert.equal(life.state, JOB_STATES.RECONNECTING);
  assert.equal(life.reconnectAttempts, 1);

  life = reduceJobLifecycle(life, { type: 'RECONNECT_OK', jobId: 'job-2' });
  assert.equal(life.state, JOB_STATES.POLLING);
  assert.equal(life.activeJobId, 'job-2');
  assert.equal(life.startDisabled, true);
  assert.equal(life.retryVisible, false);
});

test('AUDIT-002: exhausted reconnect clears job and re-enables Start', () => {
  let life = reduceJobLifecycle(createInitialJobLifecycle(), {
    type: 'JOB_STARTED',
    jobId: 'job-3',
  });
  for (let i = 0; i < MAX_RECONNECT_ATTEMPTS; i += 1) {
    life = reduceJobLifecycle(life, { type: 'POLL_TRANSPORT_ERROR' });
    life = reduceJobLifecycle(life, { type: 'RECONNECT_STARTED' });
    life = reduceJobLifecycle(life, { type: 'RECONNECT_FAILED' });
  }
  assert.equal(life.state, JOB_STATES.FAILED);
  assert.equal(life.activeJobId, null);
  assert.equal(life.clearJobId, true);
  assert.equal(life.startDisabled, false);
});

test('AUDIT-002: completed/failed/cancelled clear job and unlock Start', () => {
  for (const type of ['JOB_COMPLETED', 'JOB_FAILED', 'JOB_CANCELLED'] as const) {
    let life = reduceJobLifecycle(createInitialJobLifecycle(), {
      type: 'JOB_STARTED',
      jobId: 'job-x',
    });
    life = reduceJobLifecycle(life, { type });
    assert.equal(life.activeJobId, null);
    assert.equal(life.startDisabled, false);
    assert.equal(life.cancelDisabled, true);
    assert.equal(life.clearJobId, true);
  }
});

test('computeBackoffMs is bounded', () => {
  assert.equal(computeBackoffMs(0), 450);
  assert.ok(computeBackoffMs(20) <= 8000);
});
