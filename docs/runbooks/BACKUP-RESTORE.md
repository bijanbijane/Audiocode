# Backup / Restore Runbook (AC-11-006)

## Scope

| Asset | Environment | Backup | Retention | Encryption | Access |
|---|---|---|---|---|---|
| Cloudflare D1 (staging/prod metadata) | Staging first | `wrangler d1 export` / scheduled export to private object store **without user audio** | 30 days Staging; 90 days Production (when approved) | Provider at-rest + restricted bucket IAM | Break-glass admin only |
| PostgreSQL `pg_data` (Compose) | Local/dev | `pg_dump` via `scripts/backup-restore-drill.mjs` fixture path | 14 days local | Filesystem permissions; optional age/gpg | Operator workstation |
| Model volumes | Local | Content-addressed copies / integrity manifests | Keep N verified snapshots | Read-only mounts in Compose | Operator |

**RPO (target):** Staging metadata ≤ 24h; Local Compose ≤ 24h between operator dumps.  
**RTO (target):** Staging D1 restore drill ≤ 60 minutes; Local Postgres fixture restore ≤ 15 minutes.

Production restore requires explicit written approval. This mission only exercises **fixture / Staging-safe** drills.

## What is NOT backed up here

- User audio, transcripts, project blobs (local-first; not in D1/R2).
- Cloudflare API tokens or signing private keys (rotate via secret manager; never commit).

## Drill

```bash
node scripts/backup-restore-drill.mjs
```

Expected: creates fixture DB export, restores into temp dir, asserts table/row counts, exits 0.
