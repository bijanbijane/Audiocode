import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PACKAGE_BOUNDARY_DECISION } from './PackageBoundaryDecision.ts';

test('AC-02-014: package boundary decision matches on-disk layout', () => {
  const root = process.cwd();
  assert.equal(PACKAGE_BOUNDARY_DECISION.workspaces.backend.npmWorkspace, true);
  assert.ok(fs.existsSync(path.join(root, 'backend/package.json')));
  assert.ok(fs.existsSync(path.join(root, 'packages/audio-runtime')));
  assert.ok(fs.existsSync(path.join(root, 'packages/audition-cep-plugin')));
  assert.equal(PACKAGE_BOUNDARY_DECISION.workspaces.audioRuntime.npmWorkspace, false);
  assert.equal(PACKAGE_BOUNDARY_DECISION.workspaces.auditionCepPlugin.npmWorkspace, false);
});
