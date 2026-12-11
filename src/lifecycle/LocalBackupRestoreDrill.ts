/**
 * AC-09-008: Local user-controlled backup/restore drill helpers + size limit docs.
 */

import crypto from 'node:crypto';

export const LOCAL_COMPLETE_PACKAGE_MAX_BYTES = 64 * 1024 * 1024;

export type BackupPackageKind = 'METADATA_ONLY' | 'COMPLETE_PACKAGE';

export interface LocalBackupPackage {
  readonly kind: BackupPackageKind;
  readonly schemaVersion: number;
  readonly createdAtIso: string;
  readonly payloadJson: string;
  readonly sha256: string;
  readonly byteLength: number;
}

export function createLocalBackupPackage(params: {
  readonly kind: BackupPackageKind;
  readonly schemaVersion: number;
  readonly payload: unknown;
}): LocalBackupPackage {
  const payloadJson = JSON.stringify(params.payload);
  const byteLength = Buffer.byteLength(payloadJson, 'utf8');
  if (params.kind === 'COMPLETE_PACKAGE' && byteLength > LOCAL_COMPLETE_PACKAGE_MAX_BYTES) {
    throw Object.assign(
      new Error(
        `BACKUP_PACKAGE_TOO_LARGE: ${byteLength} > ${LOCAL_COMPLETE_PACKAGE_MAX_BYTES}. Use METADATA_ONLY or split large assets via local folder export.`,
      ),
      { code: 'BACKUP_PACKAGE_TOO_LARGE' },
    );
  }
  const sha256 = crypto.createHash('sha256').update(payloadJson, 'utf8').digest('hex');
  return {
    kind: params.kind,
    schemaVersion: params.schemaVersion,
    createdAtIso: new Date().toISOString(),
    payloadJson,
    sha256,
    byteLength,
  };
}

export function verifyAndRestoreLocalBackupPackage(
  pkg: LocalBackupPackage,
  expectedMinSchema = 1,
): unknown {
  const actual = crypto.createHash('sha256').update(pkg.payloadJson, 'utf8').digest('hex');
  if (actual !== pkg.sha256) {
    throw Object.assign(new Error('BACKUP_CHECKSUM_MISMATCH'), { code: 'BACKUP_CHECKSUM_MISMATCH' });
  }
  if (pkg.schemaVersion < expectedMinSchema) {
    throw Object.assign(new Error('BACKUP_SCHEMA_INCOMPATIBLE'), {
      code: 'BACKUP_SCHEMA_INCOMPATIBLE',
    });
  }
  return JSON.parse(pkg.payloadJson);
}
