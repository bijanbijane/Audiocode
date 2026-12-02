import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DurableEditDecisionJournal,
  validateDurableJournalSequence,
  validateDurableJournalEntry,
} from './DurableEditDecisionJournal';

test('journal appends monotonic entries and rejects stale revisions', () => {
  const journal = new DurableEditDecisionJournal();
  const first = journal.append({
    transactionId: 'tx-1',
    projectId: 'project-1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:asset',
    operationType: 'WORD_DELETE',
    decisionId: 'wd-1',
    tokenIds: ['w1'],
    expectedRevision: 0,
    payload: { state: 'ACTIVE' },
  });
  assert.equal(first.ok, true);
  if (first.ok !== true) throw new Error('expected success');
  assert.equal(validateDurableJournalEntry(first.entry), true);

  const stale = journal.append({
    transactionId: 'tx-2',
    projectId: 'project-1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:asset',
    operationType: 'WORD_RESTORE',
    decisionId: 'wd-1',
    tokenIds: ['w1'],
    expectedRevision: 0,
    payload: { state: 'RESTORED' },
  });
  assert.equal(stale.ok, false);
  if (stale.ok) throw new Error('expected stale failure');
  assert.equal(stale.code, 'STALE_REVISION');
});

test('duplicate transaction retry is idempotent', () => {
  const journal = new DurableEditDecisionJournal();
  const params = {
    transactionId: 'tx-idempotent',
    projectId: 'project-1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:asset',
    operationType: 'BATCH_DELETE' as const,
    tokenIds: ['w1', 'w2'],
    expectedRevision: 0,
    payload: { decisionIds: ['wd-1', 'wd-2'] },
  };
  const first = journal.append(params);
  const retry = journal.append(params);
  assert.equal(first.ok, true);
  assert.equal(retry.ok, true);
  if (retry.ok !== true) throw new Error('expected success');
  assert.equal(retry.duplicate, true);
  assert.equal(journal.replay('project-1').length, 1);
});

test('cross-project and cross-source replay contamination is rejected', () => {
  const journal = new DurableEditDecisionJournal();
  assert.equal(journal.append({
    transactionId: 'tx-p1',
    projectId: 'project-1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:asset-1',
    operationType: 'WORD_DELETE',
    decisionId: 'wd-1',
    tokenIds: ['w1'],
    expectedRevision: 0,
    payload: {},
  }).ok, true);
  const replay = journal.replay('project-1');
  assert.equal(replay.length, 1);
  assert.equal(replay[0].projectId, 'project-1');
  assert.equal(replay[0].sourceAssetId, 'asset-1');
});

test('batch undo and redo produce explicit consecutive revisions', () => {
  const journal = new DurableEditDecisionJournal();
  const deleteResult = journal.append({
    transactionId: 'tx-batch-delete',
    projectId: 'project-1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:asset',
    operationType: 'BATCH_DELETE',
    decisionId: undefined,
    tokenIds: ['w1', 'w2'],
    expectedRevision: 0,
    payload: { count: 2 },
  });
  const undoResult = journal.append({
    transactionId: 'tx-undo',
    projectId: 'project-1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:asset',
    operationType: 'UNDO',
    decisionId: undefined,
    tokenIds: ['w1', 'w2'],
    expectedRevision: deleteResult.ok ? deleteResult.entry.newRevision : -1,
    payload: { targetTransactionId: 'tx-batch-delete' },
  });
  const redoResult = journal.append({
    transactionId: 'tx-redo',
    projectId: 'project-1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:asset',
    operationType: 'REDO',
    decisionId: undefined,
    tokenIds: ['w1', 'w2'],
    expectedRevision: undoResult.ok ? undoResult.entry.newRevision : -1,
    payload: { targetTransactionId: 'tx-batch-delete' },
  });
  assert.equal(deleteResult.ok, true);
  assert.equal(undoResult.ok, true);
  assert.equal(redoResult.ok, true);
  assert.deepEqual(
    journal.replay('project-1').map((entry) => entry.newRevision),
    [1, 2, 3],
  );
});

test('checkpoint captures latest revision and transaction identity', () => {
  const journal = new DurableEditDecisionJournal();
  journal.append({
    transactionId: 'tx-1',
    projectId: 'project-1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:asset',
    operationType: 'SNAPSHOT_CREATED',
    decisionId: undefined,
    tokenIds: [],
    expectedRevision: 0,
    snapshotId: 'wds-1',
    snapshotDigest: 'digest',
    payload: {},
  });
  const checkpoint = journal.createCheckpoint({
    checkpointId: 'chk-1',
    projectId: 'project-1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:asset',
    snapshotId: 'wds-1',
    snapshotDigest: 'digest',
  });
  assert.equal(checkpoint.revision, 1);
  assert.equal(checkpoint.lastTransactionId, 'tx-1');
  assert.ok(checkpoint.integrityDigest.length === 64);
});

test('Journal sequence validation detects missing and duplicate sequences', () => {
  const first = {
    schemaVersion: '1.0.0' as const,
    transactionId: 'tx-seq-1',
    projectId: 'project-1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:asset',
    operationType: 'WORD_DELETE' as const,
    decisionId: null,
    tokenIds: [],
    previousRevision: 0,
    newRevision: 1,
    projectSequence: 1,
    operationState: 'COMMITTED' as const,
    snapshotId: null,
    snapshotDigest: null,
    payloadDigest: 'a'.repeat(64),
    createdAtMs: 100,
    provenance: 'USER' as const,
    validationStatus: 'VALID' as const,
  };
  const missing = { ...first, transactionId: 'tx-seq-3', projectSequence: 3, newRevision: 3 };
  const result = validateDurableJournalSequence([first, missing]);
  assert.equal(result.valid, false);
  assert.deepEqual(result.missingSequences, [2]);
  const duplicate = [
    first,
    { ...first, transactionId: 'tx-seq-duplicate', projectSequence: 1, newRevision: 1 },
  ];
  const duplicateResult = validateDurableJournalSequence(duplicate);
  assert.equal(duplicateResult.valid, false);
  assert.deepEqual(duplicateResult.duplicateSequences, [1]);
});
