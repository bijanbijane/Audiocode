import assert from 'node:assert/strict';
import test from 'node:test';

import { AutosaveCoordinator, type AutosaveState } from './AutosaveCoordinator';

test('Autosave coalesces rapid edits and verifies one durable save', async () => {
  let now = 100;
  const states: AutosaveState[] = [];
  let saveCount = 0;
  const coordinator = new AutosaveCoordinator<{ value: number }>(
    async (mutation) => {
      saveCount++;
      assert.equal(mutation.projectId, 'proj-1');
      assert.equal(mutation.expectedRevision, 3);
      assert.equal(mutation.value.value, 2);
      return true;
    },
    (state) => states.push(state),
    { debounceMs: 1, maxDelayMs: 10, maxRetries: 0, nowMs: () => now },
  );
  coordinator.schedule({
    projectId: 'proj-1',
    expectedRevision: 3,
    changeId: 'change-1',
    value: { value: 1 },
  });
  now = 101;
  coordinator.schedule({
    projectId: 'proj-1',
    expectedRevision: 3,
    changeId: 'change-1',
    value: { value: 2 },
  });
  assert.equal(coordinator.getState(), 'SCHEDULED');
  assert.equal(await coordinator.flush(), true);
  assert.equal(saveCount, 1);
  assert.equal(coordinator.getPendingMutation(), null);
  assert.equal(coordinator.getState(), 'SAVED');
  assert.deepEqual(states, ['DIRTY', 'SCHEDULED', 'DIRTY', 'SCHEDULED', 'SAVING', 'SAVED']);
});

test('Failed autosave retains pending work for retry', async () => {
  const coordinator = new AutosaveCoordinator<{ value: number }>(
    async () => false,
    () => {},
    { debounceMs: 1, maxRetries: 0, nowMs: () => 100 },
  );
  coordinator.schedule({
    projectId: 'proj-1',
    expectedRevision: 1,
    changeId: 'change-1',
    value: { value: 1 },
  });
  assert.equal(await coordinator.flush(), false);
  assert.ok(coordinator.getPendingMutation());
  assert.equal(coordinator.getState(), 'SAVE_FAILED');
});

test('Project switch cannot redirect pending autosave to another project', () => {
  const coordinator = new AutosaveCoordinator<{ value: number }>(
    async () => true,
    () => {},
  );
  coordinator.schedule({
    projectId: 'proj-1',
    expectedRevision: 1,
    changeId: 'change-1',
    value: { value: 1 },
  });
  assert.throws(
    () =>
      coordinator.schedule({
        projectId: 'proj-2',
        expectedRevision: 1,
        changeId: 'change-2',
        value: { value: 2 },
      }),
    /AUTOSAVE_PROJECT_SWITCH/,
  );
});

test('beginProjectSwitch flush barrier then allows a different project schedule', async () => {
  const saved: string[] = [];
  const coordinator = new AutosaveCoordinator<{ value: number }>(
    async (mutation) => {
      saved.push(mutation.projectId);
      return true;
    },
    () => {},
    { debounceMs: 60_000, nowMs: () => 100 },
  );
  coordinator.schedule({
    projectId: 'proj-1',
    expectedRevision: 1,
    changeId: 'change-1',
    value: { value: 1 },
  });
  const result = await coordinator.beginProjectSwitch({ mode: 'flush' });
  assert.equal(result.flushed, true);
  assert.deepEqual(saved, ['proj-1']);
  coordinator.schedule({
    projectId: 'proj-2',
    expectedRevision: 1,
    changeId: 'change-2',
    value: { value: 2 },
  });
  assert.equal(coordinator.getPendingMutation()?.projectId, 'proj-2');
  const cancelled = await coordinator.beginProjectSwitch({ mode: 'cancel' });
  assert.equal(cancelled.cancelled, true);
  assert.equal(coordinator.getPendingMutation(), null);
});

test('Conflict failures preserve pending work and report conflict', async () => {
  const states: AutosaveState[] = [];
  const coordinator = new AutosaveCoordinator<{ value: number }>(
    async () => {
      throw new Error('STALE_REVISION: project changed');
    },
    (state) => states.push(state),
    { debounceMs: 1, maxRetries: 0, nowMs: () => 100 },
  );
  coordinator.schedule({
    projectId: 'proj-1',
    expectedRevision: 1,
    changeId: 'change-1',
    value: { value: 1 },
  });
  assert.equal(await coordinator.flush(), false);
  assert.ok(coordinator.getPendingMutation());
  assert.equal(coordinator.getState(), 'CONFLICT_DETECTED');
});
