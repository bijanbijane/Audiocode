#!/usr/bin/env node
/**
 * Staging D1 uses both:
 * - schema_migrations (application ledger, written by the SQL files)
 * - d1_migrations (Wrangler ledger)
 *
 * When migrations were applied outside Wrangler (or before d1_migrations
 * existed), `wrangler d1 migrations apply` tries to re-run ALTER TABLE
 * statements and fails. This script marks any schema_migrations version as
 * already applied in d1_migrations so Wrangler only runs truly pending files.
 *
 * Staging-only. Never points at Production D1.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = path.join(ROOT, 'cloudflare/backend/wrangler.staging.toml');
const MIGRATIONS_DIR = path.join(ROOT, 'cloudflare/migrations');

function assertStagingConfig() {
  const text = fs.readFileSync(CONFIG, 'utf8');
  const name = text.match(/^name\s*=\s*"([^"]+)"/m)?.[1];
  const db = text.match(/database_name\s*=\s*"([^"]+)"/)?.[1];
  if (name !== 'audiocode-backend-staging' || db !== 'audiocode-staging-db') {
    throw new Error(`REFUSING_NON_STAGING_CONFIG name=${name} db=${db}`);
  }
}

function wranglerSql(sql) {
  const out = execFileSync(
    'npx',
    [
      '--yes',
      'wrangler@4.169.0',
      'd1',
      'execute',
      'audiocode-staging-db',
      '--remote',
      `--config=${CONFIG}`,
      `--command=${sql}`,
      '--json',
    ],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const parsed = JSON.parse(out);
  if (Array.isArray(parsed)) return parsed[0]?.results ?? [];
  return parsed?.results ?? [];
}

function migrationFiles() {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d+_.*\.sql$/.test(f))
    .sort();
}

assertStagingConfig();

wranglerSql(
  `CREATE TABLE IF NOT EXISTS d1_migrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE,
    applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
  )`,
);

const schemaRows = wranglerSql('SELECT version FROM schema_migrations ORDER BY version');
const appliedVersions = new Set(
  (Array.isArray(schemaRows) ? schemaRows : []).map((r) => r.version).filter(Boolean),
);

let marked = 0;
for (const file of migrationFiles()) {
  const version = file.replace(/\.sql$/, '');
  if (!appliedVersions.has(version)) continue;
  wranglerSql(`INSERT OR IGNORE INTO d1_migrations(name) VALUES ('${file.replace(/'/g, "''")}')`);
  marked += 1;
  console.log(`marked_applied ${file}`);
}

console.log(
  JSON.stringify({
    ok: true,
    stagingDb: 'audiocode-staging-db',
    schemaVersions: [...appliedVersions],
    marked,
  }),
);
