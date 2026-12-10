import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  LocalAccountScopeError,
  assertOwnerMayClaim,
  stampOwnerAccountId,
} from './LocalAccountNamespace';

test('AC-09-001 Path A: two accounts on one profile cannot claim foreign ownership without switch', () => {
  const project = stampOwnerAccountId({ id: 'p1', name: 'Demo' }, { ownerAccountId: 'acct_a' });
  assert.equal(project.ownerAccountId, 'acct_a');
  assert.throws(
    () => assertOwnerMayClaim(project.ownerAccountId, 'acct_b'),
    (err: unknown) => err instanceof LocalAccountScopeError,
  );
  assert.doesNotThrow(() => assertOwnerMayClaim(project.ownerAccountId, 'acct_a'));
});

test('AC-09-001 Path A: ADR documents Browser Profile scope (not independent local DB password)', () => {
  const adr = fs.readFileSync(
    path.join(process.cwd(), 'docs/engineering/ADR-LOCAL-ACCOUNT-SCOPE.md'),
    'utf8',
  );
  assert.match(adr, /Path A/i);
  assert.match(adr, /Browser Origin|Profile/i);
  assert.match(adr, /no.*independent local DB username\/password/i);
});
