import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const migrationsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../migrations',
);

test('canonical D1 migrations have unique numeric prefixes 0001-0008', () => {
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  assert.deepEqual(files, [
    '0001_platform_core.sql',
    '0002_license_seat_index.sql',
    '0003_aud10_auth_lifecycle.sql',
    '0004_referral_program.sql',
    '0005_panels_admin_account.sql',
    '0006_admin_remediation_authz.sql',
    '0007_admin_rbac_users_role.sql',
    '0008_analytics_core.sql',
  ]);
  const prefixes = files.map((f) => f.slice(0, 4));
  assert.equal(new Set(prefixes).size, prefixes.length, 'duplicate migration prefixes');
});

test('0007 adds users.role without rewriting core identity tables', () => {
  const sql = fs.readFileSync(path.join(migrationsDir, '0007_admin_rbac_users_role.sql'), 'utf8');
  assert.match(sql, /ADD COLUMN role/i);
  assert.doesNotMatch(sql, /DROP TABLE users/i);
  assert.doesNotMatch(sql, /CREATE TABLE users/i);
});

test('0008 analytics DDL is observational and excludes private content stores', () => {
  const sql = fs.readFileSync(path.join(migrationsDir, '0008_analytics_core.sql'), 'utf8');
  const ddlOnly = sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS analytics_events/);
  assert.match(sql, /analytics_daily_rollups/);
  assert.match(sql, /analytics_ingest_dead_letters/);
  assert.doesNotMatch(ddlOnly, /\btranscript/i);
  assert.doesNotMatch(ddlOnly, /\baudio_blob\b/i);
  assert.doesNotMatch(ddlOnly, /CREATE TABLE IF NOT EXISTS subscriptions/);
  assert.doesNotMatch(ddlOnly, /CREATE TABLE IF NOT EXISTS payment_orders/);
});

test('wrangler migrations_dir points at cloudflare/migrations', () => {
  const toml = fs.readFileSync(
    path.resolve(migrationsDir, '../backend/wrangler.toml'),
    'utf8',
  );
  assert.match(toml, /migrations_dir\s*=\s*"\.\.\/migrations"/);
});
