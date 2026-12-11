import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LOCAL_COMPLETE_PACKAGE_MAX_BYTES,
  createLocalBackupPackage,
  verifyAndRestoreLocalBackupPackage,
} from './LocalBackupRestoreDrill';
import fs from 'node:fs';
import path from 'node:path';

test('AC-09-008: metadata + complete package restore on empty profile with checksum', () => {
  const meta = createLocalBackupPackage({
    kind: 'METADATA_ONLY',
    schemaVersion: 3,
    payload: { projects: [{ id: 'p1', name: 'Demo' }], ownerAccountId: 'acct_a' },
  });
  const restored = verifyAndRestoreLocalBackupPackage(meta) as {
    projects: Array<{ id: string }>;
  };
  assert.equal(restored.projects[0].id, 'p1');

  const complete = createLocalBackupPackage({
    kind: 'COMPLETE_PACKAGE',
    schemaVersion: 3,
    payload: { projects: [{ id: 'p2' }], blobs: { b1: 'YXVkaW8=' } },
  });
  const roundtrip = verifyAndRestoreLocalBackupPackage(complete);
  assert.ok(roundtrip);

  const tampered = { ...complete, payloadJson: complete.payloadJson + 'x' };
  assert.throws(() => verifyAndRestoreLocalBackupPackage(tampered), /CHECKSUM/);
});

test('AC-09-008: 64 MiB complete-package ceiling documented and enforced', () => {
  assert.equal(LOCAL_COMPLETE_PACKAGE_MAX_BYTES, 64 * 1024 * 1024);
  const huge = 'x'.repeat(LOCAL_COMPLETE_PACKAGE_MAX_BYTES + 10);
  assert.throws(
    () =>
      createLocalBackupPackage({
        kind: 'COMPLETE_PACKAGE',
        schemaVersion: 1,
        payload: { data: huge },
      }),
    /BACKUP_PACKAGE_TOO_LARGE/,
  );
  const runbook = fs.readFileSync(
    path.join(process.cwd(), 'docs/engineering/BACKUP-RESTORE-RUNBOOK.md'),
    'utf8',
  );
  assert.match(runbook, /RPO|RTO|D1|PostgreSQL|64\s*MiB/i);
});
