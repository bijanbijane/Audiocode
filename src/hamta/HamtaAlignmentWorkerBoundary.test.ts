import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createMacrotaskHamtaAlignmentWorkerPort,
  scheduleHamtaAlignmentJob,
  type HamtaAlignmentJobProgress,
} from './HamtaAlignmentWorkerBoundary.ts';

test('AC-02-013: HAMTA job boundary supports progress and cancel', async () => {
  const port = createMacrotaskHamtaAlignmentWorkerPort();
  const events: HamtaAlignmentJobProgress[] = [];
  const jobId = 'hamta_job_1';

  const pending = scheduleHamtaAlignmentJob({
    port,
    jobId,
    onProgress: (p) => events.push(p),
    work: async (signal) => {
      await new Promise((r) => setTimeout(r, 30));
      if (signal.aborted) {
        const err = new Error('HAMTA_ALIGNMENT_CANCELLED');
        (err as Error & { code?: string }).code = 'HAMTA_ALIGNMENT_CANCELLED';
        throw err;
      }
      return { ok: true };
    },
  });

  port.cancel(jobId);
  await assert.rejects(() => pending, /CANCEL/);
  assert.ok(events.some((e) => e.state === 'QUEUED' || e.state === 'RUNNING'));
  assert.ok(events.some((e) => e.state === 'CANCELLED'));
});

test('AC-02-013: successful job completes off the scheduling turn', async () => {
  const port = createMacrotaskHamtaAlignmentWorkerPort();
  let turned = false;
  const done = scheduleHamtaAlignmentJob({
    port,
    jobId: 'hamta_ok',
    work: async () => {
      assert.equal(turned, true);
      return 42;
    },
  });
  turned = true;
  assert.equal(await done, 42);
});
