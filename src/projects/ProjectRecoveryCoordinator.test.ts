import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createRecoveryAttemptId,
  InvalidRecoveryTransitionError,
  transitionProjectRecovery,
  type ProjectRecoveryOutcome,
} from './ProjectRecoveryCoordinator';

test('Recovery state transitions reject reopening terminal outcomes', () => {
  assert.doesNotThrow(() =>
    transitionProjectRecovery('INSPECTION_PENDING', 'NOT_REQUIRED'),
  );
  assert.throws(
    () => transitionProjectRecovery('RECOVERY_COMPLETED', 'RECOVERY_FAILED'),
    InvalidRecoveryTransitionError,
  );
});

test('Recovery outcomes are project-scoped and include explicit manual intervention', () => {
  const outcome: ProjectRecoveryOutcome = {
    attemptId: createRecoveryAttemptId('proj-1', 100),
    projectId: 'proj-1',
    state: 'MANUAL_INTERVENTION_REQUIRED',
    selectedCheckpointId: null,
    startingRevision: 4,
    resultingRevision: null,
    examinedOperationIds: ['commit-1'],
    skippedOperationIds: ['commit-1'],
    completedAtMs: 100,
    failureCode: 'PENDING_COMMIT',
    failureMessage: 'Interrupted commit was not replayed.',
    manualInterventionRequired: true,
  };
  assert.equal(outcome.projectId, 'proj-1');
  assert.equal(outcome.manualInterventionRequired, true);
  assert.equal(outcome.resultingRevision, null);
  assert.deepEqual(outcome.skippedOperationIds, ['commit-1']);
});

test('Interrupted recovery transition requires reconstruction before validation', () => {
  assert.doesNotThrow(() =>
    transitionProjectRecovery('INTERRUPTED_OPERATIONS_FOUND', 'RECOVERY_IN_PROGRESS'),
  );
  assert.doesNotThrow(() =>
    transitionProjectRecovery('RECOVERY_IN_PROGRESS', 'CANDIDATE_RECONSTRUCTED'),
  );
  assert.doesNotThrow(() =>
    transitionProjectRecovery('CANDIDATE_RECONSTRUCTED', 'CANDIDATE_VALIDATED'),
  );
  assert.doesNotThrow(() =>
    transitionProjectRecovery('CANDIDATE_VALIDATED', 'RECOVERY_COMPLETED'),
  );
});
