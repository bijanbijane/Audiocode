import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createCooperativeChunkedHamtaAlignmentWorkerPort,
  createMacrotaskHamtaAlignmentWorkerPort,
  scheduleHamtaAlignmentJob,
  yieldCooperativeHamtaChunk,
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

test('AC-15-014: cooperative chunked port yields between progress reports and is not off-thread', async () => {
  const port = createCooperativeChunkedHamtaAlignmentWorkerPort();
  assert.equal(port.executesOffMainThread, false);

  const yields: number[] = [];
  const events: HamtaAlignmentJobProgress[] = [];
  const originalSetTimeout = globalThis.setTimeout;
  let yieldCount = 0;
  // Count cooperative setTimeout(0) yields used by the port.
  (globalThis as { setTimeout: typeof setTimeout }).setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
    if (ms === 0 || ms === undefined) yieldCount += 1;
    return originalSetTimeout(fn as never, ms as never, ...(args as never[]));
  }) as unknown as typeof setTimeout;

  try {
    const result = await scheduleHamtaAlignmentJob({
      port,
      jobId: 'coop_1',
      onProgress: (p) => events.push(p),
      work: async (signal, report) => {
        for (let i = 0; i < 3; i++) {
          if (signal.aborted) throw new Error('HAMTA_ALIGNMENT_CANCELLED');
          await report(20 * (i + 1), `chunk-${i}`);
          yields.push(i);
          await yieldCooperativeHamtaChunk();
        }
        return 'ok';
      },
    });
    assert.equal(result, 'ok');
    assert.deepEqual(yields, [0, 1, 2]);
    assert.ok(yieldCount >= 3, `expected cooperative yields, got ${yieldCount}`);
    assert.ok(events.some((e) => e.state === 'COMPLETED'));
  } finally {
    globalThis.setTimeout = originalSetTimeout;
  }
});

test('AC-15-014: cooperative cancel is observed between chunk yields', async () => {
  const port = createCooperativeChunkedHamtaAlignmentWorkerPort();
  const jobId = 'coop_cancel';
  const pending = scheduleHamtaAlignmentJob({
    port,
    jobId,
    work: async (signal, report) => {
      await report(10, 'start');
      await yieldCooperativeHamtaChunk();
      await new Promise((r) => setTimeout(r, 20));
      if (signal.aborted) {
        const err = new Error('HAMTA_ALIGNMENT_CANCELLED');
        (err as Error & { code?: string }).code = 'HAMTA_ALIGNMENT_CANCELLED';
        throw err;
      }
      await report(50, 'mid');
      return 'should-not';
    },
  });
  await yieldCooperativeHamtaChunk();
  port.cancel(jobId);
  await assert.rejects(() => pending, /CANCEL/);
});
