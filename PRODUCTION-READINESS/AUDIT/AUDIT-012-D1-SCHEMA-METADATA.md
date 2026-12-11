# AUDIT-012 — D1 list metadata vs schema catalog

## Finding
Cloudflare D1 account listing for `audiocode-staging-db` reported `num_tables=0`, while a read-only `sqlite_master` query enumerated ~25 application tables.

## Root cause (confirmed)
Listing `num_tables` is **non-authoritative Cloudflare metadata**. The live schema catalog (`sqlite_master`) is the evidence source. This is an observability/metadata discrepancy, not missing tables or a broken migration set.

## Decision
- **RETAIN** D1 schema; do **not** mutate schema to change listing counts.
- Prefer `scripts/d1-schema-table-count.mjs` / `sqlite_master` for audit evidence.
- Investigate Cloudflare metadata reporting separately (external / platform support).

## Evidence helper
```bash
node scripts/d1-schema-table-count.mjs --query-sql
# After exporting query results:
node scripts/d1-schema-table-count.mjs --json path/to/rows.json
```

## Disposition
`NOT_APPLICABLE_WITH_EVIDENCE` for schema mutation; remaining Cloudflare metadata discrepancy may stay `BLOCKED_EXTERNAL_ACTION` pending platform fix.
