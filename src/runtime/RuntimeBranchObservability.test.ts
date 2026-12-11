import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearRuntimeBranchEvents,
  emitRuntimeBranchEvent,
  getRecentRuntimeBranchEvents,
  subscribeRuntimeBranchEvents,
} from './RuntimeBranchObservability';

test('WASM-F008: emitRuntimeBranchEvent records backend selection without PII', () => {
  clearRuntimeBranchEvents();
  const seen: string[] = [];
  const unsub = subscribeRuntimeBranchEvents((e) => seen.push(`${e.stage}:${e.backend}:${e.ok}`));
  emitRuntimeBranchEvent({
    stage: 'backend_selection',
    ok: true,
    backend: 'wasm',
    detail: 'providers=["wasm"]',
  });
  emitRuntimeBranchEvent({ stage: 'inference', ok: true, backend: 'wasm' });
  assert.deepEqual(seen, ['backend_selection:wasm:true', 'inference:wasm:true']);
  assert.equal(getRecentRuntimeBranchEvents().length, 2);
  unsub();
  clearRuntimeBranchEvents();
  assert.equal(getRecentRuntimeBranchEvents().length, 0);
});
