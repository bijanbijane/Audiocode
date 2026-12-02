import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildDuplicatedProjectRecord,
  isPersistedProjectRecordValid,
  type PersistedProjectRecord,
} from './projectLibraryLogic';
import {
  MAX_IMPORTED_SOURCE_BYTES,
  verifySourceAssetIntegrity,
  type ProjectStoreError,
} from './projectLibraryStore';

async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function validLegacyProject(): PersistedProjectRecord {
  return {
    id: 'proj_legacy',
    schemaVersion: 1,
    name: 'Legacy Project',
    sourceFileName: 'legacy.wav',
    sourceFileType: 'wav',
    sourceFileSizeBytes: 3,
    audioBlobId: 'blob_legacy',
    durationSec: 1,
    sampleRate: 48000,
    trackCount: 0,
    wordCount: 0,
    pendingSuggestionCount: 0,
    status: 'editing',
    storageState: 'indexeddb-local',
    createdAtMs: 1,
    updatedAtMs: 1,
    lastOpenedAtMs: 1,
    waveformPreviewPeaks: null,
    tracks: [],
    tokens: [],
    recommendations: [],
  };
}

test('Source import limit is explicit and bounded', () => {
  assert.equal(MAX_IMPORTED_SOURCE_BYTES, 512 * 1024 * 1024);
});

test('Legacy project records remain valid without destructive migration', () => {
  assert.equal(isPersistedProjectRecordValid(validLegacyProject()), true);
});

test('Verified source metadata requires a SHA-256 digest', () => {
  const project = {
    ...validLegacyProject(),
    sourceIntegrityState: 'VERIFIED',
  };
  assert.equal(isPersistedProjectRecordValid(project), false);
});

test('Source SHA-256 verification accepts unchanged source bytes', async () => {
  const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' });
  const digest = await sha256Hex(blob);
  const verified = await verifySourceAssetIntegrity({
    blob,
    sourceFileSizeBytes: blob.size,
    sourceSha256: digest,
    sourceIntegrityState: 'VERIFIED',
    blobSha256: digest,
  });
  assert.equal(verified, digest);
});

test('Source size mismatch is rejected', async () => {
  const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' });
  await assert.rejects(
    verifySourceAssetIntegrity({
      blob,
      sourceFileSizeBytes: 4,
      sourceSha256: await sha256Hex(blob),
      sourceIntegrityState: 'VERIFIED',
      blobSha256: await sha256Hex(blob),
    }),
    (error: unknown) => (error as ProjectStoreError).code === 'SOURCE_DIGEST_MISMATCH',
  );
});

test('Source SHA-256 mismatch is rejected', async () => {
  const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' });
  await assert.rejects(
    verifySourceAssetIntegrity({
      blob,
      sourceFileSizeBytes: blob.size,
      sourceSha256: '0'.repeat(64),
      sourceIntegrityState: 'VERIFIED',
      blobSha256: '0'.repeat(64),
    }),
    (error: unknown) => (error as ProjectStoreError).code === 'SOURCE_DIGEST_MISMATCH',
  );
});

test('Legacy source metadata is accepted without requiring a digest', async () => {
  const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' });
  const result = await verifySourceAssetIntegrity({
    blob,
    sourceFileSizeBytes: blob.size,
  });
  assert.equal(result, null);
});

test('Duplicating a project preserves source identity and independent mutable state', () => {
  const source = {
    ...validLegacyProject(),
    sourceSha256: 'a'.repeat(64),
    sourceIntegrityState: 'VERIFIED' as const,
  };
  const duplicated = buildDuplicatedProjectRecord(source, 'proj_copy', 200);
  assert.equal(duplicated.sourceSha256, source.sourceSha256);
  assert.equal(duplicated.audioBlobId, source.audioBlobId);
  assert.notEqual(duplicated.tracks, source.tracks);
});
