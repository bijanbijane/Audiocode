import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  fateOfInMemoryJobAfterRestart,
  PROCESSING_JOB_DURABILITY_POLICY,
} from './JobDurabilityPolicy.ts';

test('AC-02-008: unfinished in-memory jobs are terminal after restart (no silent forget)', () => {
  assert.equal(PROCESSING_JOB_DURABILITY_POLICY.survivesProcessRestart, false);
  assert.equal(
    fateOfInMemoryJobAfterRestart({ hadDurableStore: false, priorState: 'RUNNING' }),
    'TERMINAL_FAILED_AFTER_RESTART',
  );
  assert.equal(
    fateOfInMemoryJobAfterRestart({ hadDurableStore: false, priorState: 'QUEUED' }),
    'TERMINAL_FAILED_AFTER_RESTART',
  );
  assert.equal(PROCESSING_JOB_DURABILITY_POLICY.longFormAsync, 'NOT_IMPLEMENTED_501');
});
