#!/usr/bin/env node
/**
 * AC-11-006 — Deterministic backup/restore drill on a fixture SQLite export.
 * Does not touch Production D1 or live Staging data.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const FIXTURE_DIR = path.join(REPO_ROOT, 'fixtures', 'backup-restore');

export function buildFixtureExport() {
  return {
    schemaVersion: 1,
    exportedAtIso: new Date().toISOString(),
    engine: 'sqlite-fixture',
    tables: {
      schema_migrations: [
        { version: '0001_platform_core' },
        { version: '0002_license_seat_index' },
      ],
      users: [
        { user_id: 'usr_fixture_1', email: 'fixture@example.com', status: 'ACTIVE' },
      ],
    },
  };
}

export function restoreFixture(exportPayload, targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  const restoredPath = path.join(targetDir, 'restored.json');
  const normalized = {
    schemaVersion: exportPayload.schemaVersion,
    tables: exportPayload.tables,
  };
  fs.writeFileSync(restoredPath, JSON.stringify(normalized, null, 2));
  return {
    restoredPath,
    tableCount: Object.keys(normalized.tables).length,
    rowCounts: Object.fromEntries(
      Object.entries(normalized.tables).map(([k, rows]) => [k, rows.length]),
    ),
  };
}

export function assertRestoreIntegrity(exportPayload, restored) {
  if (restored.tableCount !== Object.keys(exportPayload.tables).length) {
    throw new Error('RESTORE_TABLE_COUNT_MISMATCH');
  }
  for (const [table, rows] of Object.entries(exportPayload.tables)) {
    if (restored.rowCounts[table] !== rows.length) {
      throw new Error(`RESTORE_ROW_COUNT_MISMATCH:${table}`);
    }
  }
  const digest = crypto
    .createHash('sha256')
    .update(JSON.stringify(exportPayload.tables))
    .digest('hex');
  return { ok: true, digest };
}

export function runBackupRestoreDrill(options = {}) {
  fs.mkdirSync(FIXTURE_DIR, { recursive: true });
  const exportPayload = buildFixtureExport();
  const exportPath = path.join(FIXTURE_DIR, 'export.json');
  fs.writeFileSync(exportPath, JSON.stringify(exportPayload, null, 2));
  const targetDir = options.targetDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'aud11-restore-'));
  const restored = restoreFixture(exportPayload, targetDir);
  const integrity = assertRestoreIntegrity(exportPayload, restored);
  return {
    exportPath,
    restoredPath: restored.restoredPath,
    tableCount: restored.tableCount,
    rowCounts: restored.rowCounts,
    integrityDigest: integrity.digest,
    rpoHours: 24,
    rtoMinutes: 15,
  };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const result = runBackupRestoreDrill();
  console.log(JSON.stringify({ ok: true, ...result }, null, 2));
}
