import test from 'node:test';
import assert from 'node:assert/strict';
import { adminForbiddenBody, isAdmin, normalizeRole } from './adminRbac';

test('normalizeRole maps only ADMIN to ADMIN', () => {
  assert.equal(normalizeRole('ADMIN'), 'ADMIN');
  assert.equal(normalizeRole('USER'), 'USER');
  assert.equal(normalizeRole('admin'), 'USER');
  assert.equal(normalizeRole(null), 'USER');
  assert.equal(normalizeRole(undefined), 'USER');
  assert.equal(normalizeRole({}), 'USER');
});

test('isAdmin is true only for ADMIN role', () => {
  assert.equal(isAdmin({ role: 'ADMIN' }), true);
  assert.equal(isAdmin({ role: 'USER' }), false);
});

test('adminForbiddenBody uses stable machine-readable shape', () => {
  assert.deepEqual(adminForbiddenBody(), {
    error: { code: 'FORBIDDEN', message: 'Admin role required' },
  });
});
