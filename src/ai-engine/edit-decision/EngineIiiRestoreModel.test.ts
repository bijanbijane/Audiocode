import test from 'node:test';
import assert from 'node:assert/strict';
import {
  recordEdlTextApplyOrigins,
  softDeleteOriginKind,
  takeOriginsOnRestore,
} from './EngineIiiRestoreModel';

test('recordEdlTextApplyOrigins merges proposal links per token', () => {
  const once = recordEdlTextApplyOrigins(
    {},
    { tokenIds: ['t1', 't2'], proposalIds: ['p1'] },
  );
  assert.deepEqual(once.t1, ['p1']);
  assert.deepEqual(once.t2, ['p1']);

  const twice = recordEdlTextApplyOrigins(once, {
    tokenIds: ['t2', 't3'],
    proposalIds: ['p2'],
  });
  assert.deepEqual(twice.t1, ['p1']);
  assert.ok(twice.t2.includes('p1') && twice.t2.includes('p2'));
  assert.deepEqual(twice.t3, ['p2']);
});

test('takeOriginsOnRestore returns proposal ids and drops restored tokens', () => {
  const origins = recordEdlTextApplyOrigins(
    {},
    { tokenIds: ['t1', 't2'], proposalIds: ['p1', 'p2'] },
  );
  const { nextOrigins, proposalIdsToReopen } = takeOriginsOnRestore(origins, ['t1']);
  assert.equal(nextOrigins.t1, undefined);
  assert.ok(nextOrigins.t2);
  assert.ok(proposalIdsToReopen.includes('p1'));
  assert.ok(proposalIdsToReopen.includes('p2'));
  assert.equal(softDeleteOriginKind(origins, 't1'), 'ENGINE_III_EDL');
  assert.equal(softDeleteOriginKind(nextOrigins, 't1'), 'MANUAL');
});
