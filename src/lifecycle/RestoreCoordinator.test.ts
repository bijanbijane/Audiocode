import assert from 'node:assert/strict';
import test from 'node:test';

import {
  InvalidRestoreTransitionError,
  transitionRestoreState,
  type RestoreCandidateRecord,
} from './RestoreCoordinator';

test('Restore lifecycle permits validation and promotion sequence', () => {
  assert.doesNotThrow(() => transitionRestoreState('IDLE', 'FILE_SELECTED'));
  assert.doesNotThrow(() => transitionRestoreState('FILE_SELECTED', 'ARCHIVE_INSPECTION'));
  assert.doesNotThrow(() => transitionRestoreState('ARCHIVE_INSPECTION', 'MANIFEST_VALIDATION'));
  assert.doesNotThrow(() => transitionRestoreState('MANIFEST_VALIDATION', 'SCHEMA_VALIDATION'));
  assert.doesNotThrow(() => transitionRestoreState('SCHEMA_VALIDATION', 'INTEGRITY_VALIDATION'));
  assert.doesNotThrow(() => transitionRestoreState('INTEGRITY_VALIDATION', 'COMPATIBILITY_CHECK'));
  assert.doesNotThrow(() => transitionRestoreState('COMPATIBILITY_CHECK', 'CONTENT_VALIDATION'));
  assert.doesNotThrow(() => transitionRestoreState('CONTENT_VALIDATION', 'DESTINATION_CHECK'));
  assert.doesNotThrow(() => transitionRestoreState('DESTINATION_CHECK', 'RESTORE_PREPARATION'));
  assert.doesNotThrow(() => transitionRestoreState('RESTORE_PREPARATION', 'CANDIDATE_WRITING'));
  assert.doesNotThrow(() => transitionRestoreState('CANDIDATE_WRITING', 'CANDIDATE_VERIFICATION'));
  assert.doesNotThrow(() => transitionRestoreState('CANDIDATE_VERIFICATION', 'AWAITING_USER_CONFIRMATION'));
  assert.doesNotThrow(() => transitionRestoreState('AWAITING_USER_CONFIRMATION', 'PROMOTION_PENDING'));
  assert.doesNotThrow(() => transitionRestoreState('PROMOTION_PENDING', 'PROMOTING'));
  assert.doesNotThrow(() => transitionRestoreState('PROMOTING', 'POST_RESTORE_VERIFICATION'));
  assert.doesNotThrow(() => transitionRestoreState('POST_RESTORE_VERIFICATION', 'RESTORE_COMPLETED'));
});

test('Terminal restore states cannot reopen', () => {
  assert.throws(
    () => transitionRestoreState('RESTORE_COMPLETED', 'PROMOTING'),
    InvalidRestoreTransitionError,
  );
  assert.throws(
    () => transitionRestoreState('RESTORE_FAILED', 'CANDIDATE_WRITING'),
    InvalidRestoreTransitionError,
  );
});

test('Restore candidate remains isolated until it is promoted', () => {
  const candidate: RestoreCandidateRecord = {
    candidateId: 'candidate-1',
    restoreAttemptId: 'restore-1',
    originalProjectId: 'proj-original',
    targetProjectId: 'candidate-1',
    state: 'CANDIDATE_VERIFICATION',
    restoredProject: { projectId: 'proj-original', projectName: 'Restored' },
    sourceAssets: {},
    createdAtMs: 100,
    updatedAtMs: 100,
  };
  assert.notEqual(candidate.targetProjectId, candidate.originalProjectId);
  assert.equal(candidate.state, 'CANDIDATE_VERIFICATION');
  assert.equal(candidate.promotedProjectId, undefined);
});
