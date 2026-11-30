import test from 'node:test';
import assert from 'node:assert/strict';
import { StreamingPeakPyramidBuilder } from './peakPyramid';
import { MemoryBudgetManager } from '../runtime/memory/MemoryBudgetManager';
import { AVAPARDAZ_MEMORY_POLICY } from '../runtime/memory/MemoryPolicy';

test('StreamingPeakPyramidBuilder accounts each level and transfers/disposes its reservation', () => {
  const budget = new MemoryBudgetManager(AVAPARDAZ_MEMORY_POLICY);
  const builder = new StreamingPeakPyramidBuilder('peak-memory-test', 48_000, [10, 100], {
    memoryBudgetManager: budget,
    expectedSampleCount: 1_000,
  });

  assert.equal(budget.getUsedBytes(), (100 + 10) * 36);
  builder.pushMonoChunk(new Float32Array(1_000).fill(0.25));
  const pyramid = builder.finalize();
  assert.equal(pyramid.levels.reduce((sum, level) => sum + level.min.length, 0), 110);
  assert.equal(builder.finalize(), pyramid);

  const reservation = builder.takeMemoryReservation();
  assert.ok(reservation);
  builder.dispose(budget);
  assert.equal(budget.getUsedBytes(), reservation.bytes);
  budget.release(reservation);
  assert.equal(budget.getUsedBytes(), 0);

  const bounded = new StreamingPeakPyramidBuilder('peak-bound-test', 48_000, [10], {
    memoryBudgetManager: budget,
    expectedSampleCount: 10,
  });
  assert.throws(() => bounded.pushMonoChunk(new Float32Array(11)), /exceeded its admitted sample count/);
  bounded.dispose(budget);
  assert.equal(budget.getUsedBytes(), 0);
});
