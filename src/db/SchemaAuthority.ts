/**
 * AC-09-003: Single Schema Authority = platform/migrations.
 * Legacy backend/db is deprecated and blocked from bootstrap/runtime apply.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const CANONICAL_MIGRATIONS_DIR_NAME = 'platform/migrations';
export const LEGACY_MIGRATIONS_DIR_NAME = 'backend/db';

export class SchemaAuthorityError extends Error {
  readonly code:
    | 'LEGACY_SCHEMA_PATH_BLOCKED'
    | 'CANONICAL_MIGRATIONS_MISSING'
    | 'MIGRATION_CHECKSUM_MISMATCH'
    | 'DUAL_SCHEMA_AUTHORITY';
  constructor(
    code: SchemaAuthorityError['code'],
    message: string,
  ) {
    super(`${code}: ${message}`);
    this.name = 'SchemaAuthorityError';
    this.code = code;
  }
}

export function resolveCanonicalMigrationsDir(repoRoot: string): string {
  return path.resolve(repoRoot, CANONICAL_MIGRATIONS_DIR_NAME);
}

export function assertNotLegacyMigrationsPath(migrationsDir: string): void {
  const normalized = path.resolve(migrationsDir).replace(/\\/g, '/');
  if (
    normalized.endsWith('/backend/db') ||
    normalized.includes('/backend/db/') ||
    /\/backend\/db$/i.test(normalized)
  ) {
    throw new SchemaAuthorityError(
      'LEGACY_SCHEMA_PATH_BLOCKED',
      `Refusing to apply legacy DDL authority at ${migrationsDir}. Use ${CANONICAL_MIGRATIONS_DIR_NAME} (ADR-002).`,
    );
  }
}

export function listCanonicalMigrationFiles(migrationsDir: string): string[] {
  assertNotLegacyMigrationsPath(migrationsDir);
  if (!fs.existsSync(migrationsDir)) {
    throw new SchemaAuthorityError(
      'CANONICAL_MIGRATIONS_MISSING',
      `Missing migrations directory: ${migrationsDir}`,
    );
  }
  return fs
    .readdirSync(migrationsDir)
    .filter((f) => /^0\d{3}_.+\.sql$/i.test(f))
    .sort((a, b) => a.localeCompare(b));
}

export function checksumMigrationFile(fullPath: string): string {
  const sql = fs.readFileSync(fullPath, 'utf8');
  return crypto.createHash('sha256').update(sql, 'utf8').digest('hex');
}

export interface SchemaFingerprint {
  readonly authority: typeof CANONICAL_MIGRATIONS_DIR_NAME;
  readonly files: readonly { readonly version: string; readonly sha256: string }[];
  readonly fingerprintSha256: string;
}

export function computeCanonicalSchemaFingerprint(repoRoot: string): SchemaFingerprint {
  const dir = resolveCanonicalMigrationsDir(repoRoot);
  const files = listCanonicalMigrationFiles(dir).map((version) => ({
    version,
    sha256: checksumMigrationFile(path.join(dir, version)),
  }));
  const material = files.map((f) => `${f.version}:${f.sha256}`).join('\n');
  return {
    authority: CANONICAL_MIGRATIONS_DIR_NAME,
    files,
    fingerprintSha256: crypto.createHash('sha256').update(material, 'utf8').digest('hex'),
  };
}

/** Simulated migration ledger for unit tests (no live Postgres required). */
export class InMemoryMigrationLedger {
  private readonly applied = new Map<string, string>();

  applyAll(migrationsDir: string): { applied: string[]; skipped: string[] } {
    assertNotLegacyMigrationsPath(migrationsDir);
    const files = listCanonicalMigrationFiles(migrationsDir);
    const applied: string[] = [];
    const skipped: string[] = [];
    for (const version of files) {
      const sha = checksumMigrationFile(path.join(migrationsDir, version));
      const existing = this.applied.get(version);
      if (existing) {
        if (existing !== sha) {
          throw new SchemaAuthorityError(
            'MIGRATION_CHECKSUM_MISMATCH',
            `Checksum mismatch for ${version}`,
          );
        }
        skipped.push(version);
        continue;
      }
      this.applied.set(version, sha);
      applied.push(version);
    }
    return { applied, skipped };
  }

  fingerprint(): string {
    const material = [...this.applied.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([v, s]) => `${v}:${s}`)
      .join('\n');
    return crypto.createHash('sha256').update(material, 'utf8').digest('hex');
  }
}

/** Compose/CI gate: active compose must not mount backend/db into initdb. */
export function assertComposeUsesCanonicalAuthority(composeYaml: string): void {
  if (/backend\/db\/.*docker-entrypoint-initdb|backend\/db:\/docker-entrypoint-initdb/i.test(composeYaml)) {
    throw new SchemaAuthorityError(
      'DUAL_SCHEMA_AUTHORITY',
      'Compose still mounts legacy backend/db into docker-entrypoint-initdb.d',
    );
  }
  if (
    /docker-entrypoint-initdb/.test(composeYaml) &&
    !/platform\/migrations/.test(composeYaml)
  ) {
    throw new SchemaAuthorityError(
      'CANONICAL_MIGRATIONS_MISSING',
      'Compose initdb must mount platform/migrations',
    );
  }
}
