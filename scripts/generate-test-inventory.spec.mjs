import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

test('test inventory is attributed to the exact checked-out revision and does not claim execution', () => {
  const root = process.cwd();
  execFileSync('node', ['scripts/generate-test-inventory.mjs'], { cwd: root, stdio: 'pipe' });
  const outputPath = path.join(root, 'docs/AVAPARDAZ/TASK_04_TEST_INVENTORY.json');
  const inventory = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();

  assert.equal(inventory.repositoryCommit, head);
  assert.equal(inventory.repository, 'bijanbijane/Audiocode');
  for (const suite of inventory.suites) {
    if (suite.skipReason === 'Not executed by inventory generation.') {
      assert.equal(suite.executed, null);
      assert.equal(suite.passed, null);
      assert.equal(suite.failed, null);
    }
  }
});
