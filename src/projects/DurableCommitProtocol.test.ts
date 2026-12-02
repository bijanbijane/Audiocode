import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createDurableCommitOperation,
  InvalidCommitTransitionError,
  isCompatibleDurableCommitOperation,
  transitionDurableCommit,
} from './DurableCommitProtocol';

function operation() {
  return createDurableCommitOperation({
    operationId: 'commit-1',
    projectId: 'proj-1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'a'.repeat(64),
    payloadDigest: 'b'.repeat(64),
    previousRevision: 4,
    newRevision: 5,
    nowMs: 100,
  });
}

test('Commit lifecycle permits only its normal state sequence', () => {
  let state = operation();
  state = transitionDurableCommit(state, 'VALIDATED', 101);
  state = transitionDurableCommit(state, 'PREPARING', 102);
  state = transitionDurableCommit(state, 'WRITING', 103);
  state = transitionDurableCommit(state, 'VERIFYING', 104);
  state = transitionDurableCommit(state, 'COMMITTED', 105);
  assert.equal(state.state, 'COMMITTED');
  assert.equal(state.createdAtMs, 100);
  assert.equal(state.updatedAtMs, 105);
});

test('Invalid commit transitions are rejected', () => {
  assert.throws(
    () => transitionDurableCommit(operation(), 'COMMITTED'),
    InvalidCommitTransitionError,
  );
});

test('Terminal committed state cannot be reopened', () => {
  let state = operation();
  state = transitionDurableCommit(state, 'VALIDATED');
  state = transitionDurableCommit(state, 'PREPARING');
  state = transitionDurableCommit(state, 'WRITING');
  state = transitionDurableCommit(state, 'VERIFYING');
  state = transitionDurableCommit(state, 'COMMITTED');
  assert.throws(
    () => transitionDurableCommit(state, 'VERIFYING'),
    InvalidCommitTransitionError,
  );
});

test('Recovery-required commit can resume preparation and writing', () => {
  let state = operation();
  state = transitionDurableCommit(state, 'VALIDATED');
  state = transitionDurableCommit(state, 'PREPARING');
  state = transitionDurableCommit(state, 'WRITING');
  state = transitionDurableCommit(state, 'RECOVERY_REQUIRED', 200, {
    code: 'RECOVERY_REQUIRED',
    message: 'Interrupted commit.',
  });
  assert.equal(state.state, 'RECOVERY_REQUIRED');
  state = transitionDurableCommit(state, 'PREPARING', 201);
  state = transitionDurableCommit(state, 'WRITING', 202);
  assert.equal(state.state, 'WRITING');
});

test('Operation identity rejects conflicting reuse', () => {
  const original = operation();
  const compatible = operation();
  const conflicting = {
    ...operation(),
    payloadDigest: 'c'.repeat(64),
  };
  assert.equal(isCompatibleDurableCommitOperation(original, compatible), true);
  assert.equal(isCompatibleDurableCommitOperation(original, conflicting), false);
});
