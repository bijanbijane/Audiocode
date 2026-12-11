import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { SMART_EDIT_OWNERSHIP } from './SmartEditOwnership.ts';

test('AC-03-011: Studio smart-edit owner is the workflow controller, HTTP is compatibility', () => {
  assert.equal(SMART_EDIT_OWNERSHIP.httpAuthoritativeForStudio, false);
  assert.equal(fs.existsSync(SMART_EDIT_OWNERSHIP.studioCanonicalOwner), true);
  assert.equal(fs.existsSync(SMART_EDIT_OWNERSHIP.httpCompatibilityRouter), true);
});
