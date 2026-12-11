import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  InMemoryMigrationLedger,
  SchemaAuthorityError,
  assertComposeUsesCanonicalAuthority,
  assertNotLegacyMigrationsPath,
  computeCanonicalSchemaFingerprint,
  resolveCanonicalMigrationsDir,
} from './SchemaAuthority';

const repoRoot = process.cwd();

test('AC-09-003: fresh bootstrap fingerprint equals canonical platform/migrations', () => {
  const fp = computeCanonicalSchemaFingerprint(repoRoot);
  assert.equal(fp.authority, 'platform/migrations');
  assert.ok(fp.files.length >= 7);
  assert.match(fp.files[0].version, /^0001_/);
  const ledger = new InMemoryMigrationLedger();
  const dir = resolveCanonicalMigrationsDir(repoRoot);
  const first = ledger.applyAll(dir);
  assert.ok(first.applied.length >= 7);
  assert.equal(first.skipped.length, 0);
  assert.equal(ledger.fingerprint(), fp.fingerprintSha256);
});

test('AC-09-003: re-run migrations is idempotent; checksum mismatch fails', () => {
  const dir = resolveCanonicalMigrationsDir(repoRoot);
  const ledger = new InMemoryMigrationLedger();
  ledger.applyAll(dir);
  const second = ledger.applyAll(dir);
  assert.equal(second.applied.length, 0);
  assert.ok(second.skipped.length >= 7);

  assert.throws(
    () => assertNotLegacyMigrationsPath(path.join(repoRoot, 'backend/db')),
    (err: unknown) =>
      err instanceof SchemaAuthorityError && err.code === 'LEGACY_SCHEMA_PATH_BLOCKED',
  );
});

test('AC-09-003: separated compose must not mount legacy backend/db', () => {
  const separated = fs.readFileSync(
    path.join(repoRoot, 'deploy/docker-compose.separated.yml'),
    'utf8',
  );
  assertComposeUsesCanonicalAuthority(separated);
  assert.doesNotMatch(separated, /backend\/db\/schema\.sql/);
  assert.match(separated, /platform\/migrations/);

  const backend = fs.readFileSync(
    path.join(repoRoot, 'deploy/docker-compose.backend.yml'),
    'utf8',
  );
  assertComposeUsesCanonicalAuthority(backend);
});
