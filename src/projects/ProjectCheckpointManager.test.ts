import assert from 'node:assert/strict';
import test from 'node:test';

import type { PersistedProjectRecord } from './projectLibraryLogic';
import type { DurableEditJournalEntry } from '../project-core/DurableEditDecisionJournal';
import {
  buildProjectCheckpoint,
  reconstructProjectCheckpoint,
  selectLatestVerifiedCheckpoint,
  verifyProjectCheckpoint,
  ProjectCheckpointError,
} from './ProjectCheckpointManager';

function project(): PersistedProjectRecord {
  return {
    id: 'proj_checkpoint',
    schemaVersion: 1,
    name: 'Checkpoint',
    sourceFileName: 'source.wav',
    sourceFileType: 'wav',
    sourceFileSizeBytes: 3,
    audioBlobId: 'blob_source',
    durationSec: 1,
    sampleRate: 48000,
    trackCount: 0,
    wordCount: 0,
    pendingSuggestionCount: 0,
    status: 'editing',
    storageState: 'indexeddb-local',
    createdAtMs: 100,
    updatedAtMs: 100,
    lastOpenedAtMs: 100,
    waveformPreviewPeaks: null,
    tracks: [],
    tokens: [],
    recommendations: [],
    editRevision: 1,
    latestEditTransactionId: 'tx_create_proj_checkpoint',
    latestJournalSequence: 1,
  };
}

function journalEntry(overrides: Partial<DurableEditJournalEntry> = {}): DurableEditJournalEntry {
  return {
    schemaVersion: '1.0.0',
    transactionId: 'tx-journal',
    projectId: 'proj_checkpoint',
    sourceAssetId: 'blob_source',
    sourceAudioHash: 'a'.repeat(64),
    operationType: 'SNAPSHOT_CREATED',
    decisionId: null,
    tokenIds: [],
    previousRevision: 1,
    newRevision: 2,
    snapshotId: null,
    snapshotDigest: null,
    payloadDigest: 'b'.repeat(64),
    createdAtMs: 200,
    provenance: 'SYSTEM',
    validationStatus: 'VALID',
    commitId: 'tx-journal',
    projectSequence: 2,
    operationState: 'COMMITTED',
    parentOperationId: 'tx_create_proj_checkpoint',
    completedAtMs: 200,
    ...overrides,
  };
}

test('Valid checkpoint creation and verification succeeds', async () => {
  const pending = await buildProjectCheckpoint({
    project: project(),
    journalEntries: [],
    pendingOperations: [],
    checkpointId: 'chk-1',
    nowMs: 300,
    sourceAssetId: 'blob_source',
    sourceAudioHash: 'a'.repeat(64),
  });
  const valid = { ...pending, lifecycleState: 'VALID' as const };
  const verified = await verifyProjectCheckpoint(valid);
  assert.equal(verified.projectId, 'proj_checkpoint');
  assert.equal(verified.coveredJournalSequence, 1);
  assert.equal(verified.snapshotDigest, verified.integrityDigest);
});

test('Checkpoint digest mismatch is rejected', async () => {
  const pending = await buildProjectCheckpoint({
    project: project(),
    journalEntries: [],
    pendingOperations: [],
    checkpointId: 'chk-2',
    nowMs: 300,
    sourceAssetId: 'blob_source',
    sourceAudioHash: 'a'.repeat(64),
  });
  await assert.rejects(
    verifyProjectCheckpoint({
      ...pending,
      lifecycleState: 'VALID',
      snapshotDigest: '0'.repeat(64),
      integrityDigest: '0'.repeat(64),
    }),
    (error: unknown) => error instanceof ProjectCheckpointError &&
      error.code === 'DIGEST_MISMATCH',
  );
});

test('Pending commit prevents checkpoint creation', async () => {
  await assert.rejects(
    buildProjectCheckpoint({
      project: project(),
      journalEntries: [],
      pendingOperations: [{ state: 'WRITING' }],
      checkpointId: 'chk-3',
      sourceAssetId: 'blob_source',
      sourceAudioHash: 'a'.repeat(64),
    }),
    (error: unknown) => error instanceof ProjectCheckpointError &&
      error.code === 'PENDING_COMMIT',
  );
});

test('Newest valid checkpoint is selected by logical sequence', async () => {
  const base = await buildProjectCheckpoint({
    project: project(),
    journalEntries: [],
    pendingOperations: [],
    checkpointId: 'chk-old',
    nowMs: 300,
    sourceAssetId: 'blob_source',
    sourceAudioHash: 'a'.repeat(64),
  });
  const old = { ...base, lifecycleState: 'VALID' as const, coveredJournalSequence: 1 };
  const newest = { ...old, checkpointId: 'chk-new', coveredJournalSequence: 4, createdAtMs: 400 };
  const selection = selectLatestVerifiedCheckpoint([old, newest], 'proj_checkpoint');
  assert.equal(selection.checkpoint?.checkpointId, 'chk-new');
});

test('Reconstruction rejects journal gaps and unsupported mutations', async () => {
  const base = await buildProjectCheckpoint({
    project: project(),
    journalEntries: [],
    pendingOperations: [],
    checkpointId: 'chk-reconstruct',
    nowMs: 300,
    sourceAssetId: 'blob_source',
    sourceAudioHash: 'a'.repeat(64),
  });
  const valid = { ...base, lifecycleState: 'VALID' as const };
  await assert.rejects(
    reconstructProjectCheckpoint({
      checkpoint: valid,
      journalEntries: [journalEntry({ projectSequence: 3, newRevision: 3 })],
      availableAssetIds: new Set(['blob_source']),
    }),
    (error: unknown) => error instanceof ProjectCheckpointError &&
      error.code === 'JOURNAL_GAP',
  );
  await assert.rejects(
    reconstructProjectCheckpoint({
      checkpoint: valid,
      journalEntries: [journalEntry({
        projectSequence: 2,
        newRevision: 2,
        operationType: 'TIMELINE_EDIT',
      })],
      availableAssetIds: new Set(['blob_source']),
    }),
    (error: unknown) => error instanceof ProjectCheckpointError &&
      error.code === 'UNSUPPORTED_MUTATION',
  );
});

test('Reconstruction succeeds from checkpoint with no later mutation', async () => {
  const base = await buildProjectCheckpoint({
    project: project(),
    journalEntries: [],
    pendingOperations: [],
    checkpointId: 'chk-no-later',
    nowMs: 300,
    sourceAssetId: 'blob_source',
    sourceAudioHash: 'a'.repeat(64),
  });
  const valid = { ...base, lifecycleState: 'VALID' as const };
  const candidate = await reconstructProjectCheckpoint({
    checkpoint: valid,
    journalEntries: [],
    availableAssetIds: new Set(['blob_source']),
  });
  assert.equal(candidate.project.id, 'proj_checkpoint');
  assert.equal(candidate.appliedJournalEntries.length, 0);
});

test('Reconstruction advances only to the verified supported journal lineage', async () => {
  const base = await buildProjectCheckpoint({
    project: project(),
    journalEntries: [],
    pendingOperations: [],
    checkpointId: 'chk-lineage',
    nowMs: 300,
    sourceAssetId: 'blob_source',
    sourceAudioHash: 'a'.repeat(64),
  });
  const valid = { ...base, lifecycleState: 'VALID' as const };
  const candidate = await reconstructProjectCheckpoint({
    checkpoint: valid,
    journalEntries: [journalEntry({ projectSequence: 2, newRevision: 2 })],
    availableAssetIds: new Set(['blob_source']),
  });
  assert.equal(candidate.project.editRevision, 2);
  assert.equal(candidate.project.latestJournalSequence, 2);
  assert.equal(candidate.project.latestEditTransactionId, 'tx-journal');
});
