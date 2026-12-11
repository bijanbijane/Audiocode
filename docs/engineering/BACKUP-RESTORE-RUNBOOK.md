# Backup & Restore Runbook (AC-09-008)

## Local user-controlled backup

| Kind | Contents | Limit | Validation |
| --- | --- | --- | --- |
| `METADATA_ONLY` | Project records, preferences, ownerAccountId | unbounded JSON (practical UI limits) | SHA-256 of payload |
| `COMPLETE_PACKAGE` | Metadata + small embedded blobs | **64 MiB** (`LOCAL_COMPLETE_PACKAGE_MAX_BYTES`) | SHA-256; reject oversize |

**Large audio alternative:** export assets to a local folder (OPFS/filesystem) alongside metadata-only backup — never upload user audio to Cloud object storage.

**Restore drill:** `src/lifecycle/LocalBackupRestoreDrill.test.ts` restores onto an empty in-memory profile and verifies checksum + schema compatibility.

## Cloud non-prod (Account/Billing only — no user audio)

### D1 (Cloudflare)

```bash
# Export (non-prod)
npx wrangler d1 export AUDIOCODE_PLATFORM --output /tmp/d1-backup.sql --env staging

# Restore into a fresh non-prod database
npx wrangler d1 execute AUDIOCODE_PLATFORM --file=/tmp/d1-backup.sql --env staging
```

### PostgreSQL (platform/migrations authority)

```bash
# Backup
pg_dump "$DATABASE_URL" --format=custom --file=/tmp/pg-platform.dump

# Restore (empty target)
pg_restore --clean --if-exists --dbname="$DATABASE_URL_RESTORE" /tmp/pg-platform.dump
```

## Objectives

| System | RPO target | RTO target |
| --- | --- | --- |
| Local complete package | User-controlled (last successful export) | Minutes (re-import on empty profile) |
| D1 staging | ≤ 24h (daily export) | ≤ 4h |
| PostgreSQL staging | ≤ 24h | ≤ 4h |

**Never** include user Audio/Transcript/Project content in Cloud backups — Account/Billing/Referral only.
