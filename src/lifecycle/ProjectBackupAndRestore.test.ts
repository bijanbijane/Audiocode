import assert from 'node:assert/strict';
import test from 'node:test';

import { ProjectBackupAndRestore } from './ProjectBackupAndRestore';
import type { PersistedProjectEnvelope } from './VersionCompatibilityContract';

function project(): PersistedProjectEnvelope {
  return {
    schemaVersion: 2,
    projectId: 'proj_backup',
    projectName: 'Portable Backup',
    createdAtMs: 100,
    updatedAtMs: 200,
  };
}

test('Complete backup includes and verifies source bytes', async () => {
  const source = new Uint8Array([1, 2, 3, 4]);
  const result = await ProjectBackupAndRestore.createBackup({
    project: project(),
    mode: 'COMPLETE_PACKAGE',
    selectedAudioAssets: { 'source.wav': source },
    maxPackageBytes: 1024 * 1024,
  });
  assert.equal(result.ok, true);
  assert.equal(result.backup?.completenessStatus, 'COMPLETE');
  assert.equal(result.backup?.archiveFormatId, 'AVAPARDAZ_PROJECT_BACKUP');
  assert.ok(result.packageJson);
  const restore = await ProjectBackupAndRestore.restoreBackup({
    backupJson: result.packageJson!,
    existingProjectIds: [],
  });
  assert.equal(restore.ok, true);
  assert.equal(restore.embeddedAssetsCount, 1);
});

test('Metadata backup is explicitly classified and requires no embedded asset', async () => {
  const result = await ProjectBackupAndRestore.createBackup({
    project: project(),
    mode: 'METADATA_ONLY',
  });
  assert.equal(result.ok, true);
  assert.equal(result.backup?.completenessStatus, 'METADATA_ONLY');
  assert.equal(result.backup?.embeddedAudioBase64, undefined);
});

test('Complete backup rejects missing source inventory', async () => {
  const result = await ProjectBackupAndRestore.createBackup({
    project: project(),
    mode: 'COMPLETE_PACKAGE',
  });
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /verified source asset/);
});

test('Backup checksum mismatch is rejected', async () => {
  const result = await ProjectBackupAndRestore.createBackup({
    project: project(),
    mode: 'METADATA_ONLY',
  });
  assert.ok(result.packageJson);
  const parsed = JSON.parse(result.packageJson!);
  parsed.projectName = 'Tampered';
  const restore = await ProjectBackupAndRestore.restoreBackup({
    backupJson: JSON.stringify(parsed),
    existingProjectIds: [],
  });
  assert.equal(restore.ok, false);
  assert.match(restore.error ?? '', /checksum/i);
});

test('Unsafe or duplicate archive paths are rejected', async () => {
  const result = await ProjectBackupAndRestore.createBackup({
    project: project(),
    mode: 'METADATA_ONLY',
  });
  assert.ok(result.packageJson);
  const parsed = JSON.parse(result.packageJson!);
  parsed.manifestEntries = [
    { fileName: '../source.wav', role: 'SOURCE_AUDIO_BYTES', byteLength: 1, sha256Hex: '0'.repeat(64) },
  ];
  const restore = await ProjectBackupAndRestore.restoreBackup({
    backupJson: JSON.stringify(parsed),
    existingProjectIds: [],
  });
  assert.equal(restore.ok, false);
});
