#!/usr/bin/env node
/**
 * AUDIT-012 — Prefer sqlite_master schema query over Cloudflare D1 list metadata.
 *
 * Cloudflare account listing may report `num_tables=0` while the live schema
 * catalog (sqlite_master) shows the real application tables. Listing metadata
 * is non-authoritative; do not mutate schema to "fix" the listing count.
 *
 * Usage:
 *   node scripts/d1-schema-table-count.mjs --json path/to/sqlite_master_rows.json
 *   node scripts/d1-schema-table-count.mjs --query-sql
 *
 * When `--json` is omitted, prints the recommended read-only SQL and exits 0
 * (documentation / operator helper). Live D1 access requires Wrangler credentials.
 */
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);

const QUERY_SQL = `SELECT name, type
FROM sqlite_master
WHERE type IN ('table', 'view')
  AND name NOT LIKE 'sqlite_%'
  AND name NOT LIKE '_cf_%'
ORDER BY type, name;`;

function printHelp() {
  console.log(`AUDIT-012 D1 schema table count helper

${QUERY_SQL}

Flags:
  --query-sql     Print the read-only schema query and exit
  --json <file>   Count tables from a JSON array of {name,type} rows
  --help          This help
`);
}

if (args.includes('--help') || args.includes('-h')) {
  printHelp();
  process.exit(0);
}

if (args.includes('--query-sql') || args.length === 0) {
  console.log('# AUDIT-012: authoritative D1 schema catalog query (read-only)');
  console.log('# Do NOT use Cloudflare list num_tables as source of truth.');
  console.log(QUERY_SQL);
  if (!args.includes('--json')) {
    process.exit(0);
  }
}

const jsonFlag = args.indexOf('--json');
if (jsonFlag >= 0) {
  const path = args[jsonFlag + 1];
  if (!path) {
    console.error('--json requires a file path');
    process.exit(2);
  }
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const rows = Array.isArray(raw) ? raw : raw.results ?? raw.rows ?? [];
  const tables = rows.filter(
    (r) =>
      r &&
      r.type === 'table' &&
      typeof r.name === 'string' &&
      !r.name.startsWith('sqlite_') &&
      !r.name.startsWith('_cf_'),
  );
  const views = rows.filter((r) => r && r.type === 'view');
  const out = {
    source: 'sqlite_master',
    authoritative: true,
    listMetadataAuthoritative: false,
    note:
      'Cloudflare D1 list num_tables may report 0; prefer this schema query for audit evidence.',
    tableCount: tables.length,
    viewCount: views.length,
    tables: tables.map((t) => t.name).sort(),
  };
  console.log(JSON.stringify(out, null, 2));
  process.exit(0);
}
