import test from 'node:test';
import assert from 'node:assert/strict';
import {
  areProtectedActionsEnabled,
  createInitialBootstrapSnapshot,
  reduceBootstrapState,
} from './StudioBootstrapState';

test('AC-08-007: BOOTING blocks protected actions until READY', () => {
  let s = createInitialBootstrapSnapshot();
  assert.equal(s.phase, 'BOOTING');
  assert.equal(areProtectedActionsEnabled(s), false);
  s = reduceBootstrapState(s, { type: 'PERSIST', ok: true });
  s = reduceBootstrapState(s, { type: 'RECOVERY', ok: true });
  assert.equal(areProtectedActionsEnabled(s), false);
  s = reduceBootstrapState(s, { type: 'CALIBRATION', ok: true });
  assert.equal(s.phase, 'READY');
  assert.equal(areProtectedActionsEnabled(s), true);
});

test('AC-08-007: recovery fail → FAILED; calibration reject → DEGRADED without hang', () => {
  let s = createInitialBootstrapSnapshot();
  s = reduceBootstrapState(s, { type: 'PERSIST', ok: true });
  s = reduceBootstrapState(s, { type: 'RECOVERY', ok: false, error: 'lock busy' });
  assert.equal(s.phase, 'FAILED');
  assert.equal(areProtectedActionsEnabled(s), false);

  s = createInitialBootstrapSnapshot();
  s = reduceBootstrapState(s, { type: 'PERSIST', ok: true });
  s = reduceBootstrapState(s, { type: 'RECOVERY', ok: true });
  s = reduceBootstrapState(s, { type: 'CALIBRATION', ok: false, error: 'gpu probe rejected' });
  assert.equal(s.phase, 'DEGRADED');
  assert.equal(areProtectedActionsEnabled(s), true);
});

test('AC-08-007: StrictMode double START resets to BOOTING', () => {
  let s = createInitialBootstrapSnapshot();
  s = reduceBootstrapState(s, { type: 'PERSIST', ok: true });
  s = reduceBootstrapState(s, { type: 'START' });
  assert.equal(s.phase, 'BOOTING');
  assert.equal(s.persistOk, null);
});

test('AC-08-007: persist false degrades instead of blocking Studio shell', () => {
  let s = createInitialBootstrapSnapshot();
  s = reduceBootstrapState(s, { type: 'RECOVERY', ok: true });
  s = reduceBootstrapState(s, { type: 'CALIBRATION', ok: true });
  s = reduceBootstrapState(s, { type: 'PERSIST', ok: false });
  assert.equal(s.phase, 'DEGRADED');
  assert.equal(s.errorCode, 'STORAGE_PERSIST_DENIED');
  assert.equal(areProtectedActionsEnabled(s), true);
});
