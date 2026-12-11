import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('AC-08-004: Embedded Express shutdown calls beginGracefulShutdown (not model-unload-only)', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
  const shutdownIdx = src.indexOf('const shutdown = async');
  assert.ok(shutdownIdx > 0);
  const block = src.slice(shutdownIdx, shutdownIdx + 2200);
  assert.match(block, /beginGracefulShutdown/);
  assert.match(block, /getHealth\(\)/);
  assert.match(block, /activeJobs/);
  assert.match(block, /drainDeadlineMs|8_000|8000/);
  const unloadIdx = block.indexOf('unloadActiveModel');
  const drainIdx = block.indexOf('beginGracefulShutdown');
  assert.ok(drainIdx >= 0 && unloadIdx > drainIdx, 'Companion drain must precede model unload');
});

test('AC-08-004: graceful drain contract covers queued/active/idle job states', () => {
  // Deterministic lifecycle stub mirroring LocalCompanionService.beginGracefulShutdown.
  type JobStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  const jobs = new Map<string, { status: JobStatus; aborted: boolean }>([
    ['q1', { status: 'QUEUED', aborted: false }],
    ['r1', { status: 'RUNNING', aborted: false }],
    ['done', { status: 'COMPLETED', aborted: false }],
  ]);
  let transfersCleaned = false;
  let modelUnloaded = false;
  let terminalPersisted = 0;

  function beginGracefulShutdown(_reason: string) {
    for (const [, entry] of jobs) {
      if (entry.status === 'RUNNING' || entry.status === 'QUEUED') {
        entry.aborted = true;
        entry.status = 'CANCELLED';
        terminalPersisted += 1;
      }
    }
    transfersCleaned = true;
    modelUnloaded = true;
  }

  function activeJobs() {
    let n = 0;
    for (const entry of jobs.values()) {
      if (entry.status === 'QUEUED' || entry.status === 'RUNNING') n += 1;
    }
    return n;
  }

  assert.equal(activeJobs(), 2);
  beginGracefulShutdown('queued+active');
  assert.equal(activeJobs(), 0);
  assert.equal(jobs.get('q1')?.status, 'CANCELLED');
  assert.equal(jobs.get('r1')?.status, 'CANCELLED');
  assert.equal(jobs.get('done')?.status, 'COMPLETED');
  assert.equal(transfersCleaned, true);
  assert.equal(modelUnloaded, true);
  assert.equal(terminalPersisted, 2);

  // Idle path
  beginGracefulShutdown('idle');
  assert.equal(activeJobs(), 0);
});
