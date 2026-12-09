import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HamtaWorkspaceRegistry } from '../hamta/HamtaWorkspaceRegistry.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('AC-03-003: benchmark execute stays NOT_MEASURED without approved gold', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hamta-gold-gate-'));
  try {
    const registry = new HamtaWorkspaceRegistry({ workspaceRoot: process.cwd(), corpusDir: tmp });
    const outcome = await registry.executeBenchmarkOnDiskCorpus();
    assert.equal(outcome.executed, false);
    assert.equal(outcome.status, 'NOT_MEASURED_NO_GOLD_CORPUS_ON_DISK');
    assert.equal(outcome.run, null);
    assert.match(outcome.message, /NOT_MEASURED/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
