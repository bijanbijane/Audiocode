import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldAnnounceStatusOnce } from './announceStatusOnce';

test('AC-04-007: announces only on transition into error', () => {
  assert.equal(shouldAnnounceStatusOnce(null, 'load failed'), true);
  assert.equal(shouldAnnounceStatusOnce('load failed', 'load failed'), false);
  assert.equal(shouldAnnounceStatusOnce('load failed', null), false);
  assert.equal(shouldAnnounceStatusOnce(null, null), false);
  assert.equal(shouldAnnounceStatusOnce('old', 'new failure'), true);
});
