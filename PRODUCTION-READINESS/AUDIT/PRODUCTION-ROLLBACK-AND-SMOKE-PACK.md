# Production Rollback and Smoke Pack

**Do not execute Production deploy or rollback without Level-3 approval.**

## Exact commit

Record after PR #19 merges:

```text
git rev-parse origin/main
```

## Rollback commands (template only)

```bash
# Example — replace VERSION_ID with last known-good Production Worker version
# npx wrangler rollback --name audiocode-frontend --version-id <VERSION_ID>
# npx wrangler rollback --name audiocode-backend --version-id <VERSION_ID>
```

Prefer the repository’s Production GitHub workflow if one exists; never point Staging wrangler configs at Production names.

## Smoke matrix

| Check | Expect |
|---|---|
| Frontend `/` | 200 |
| `/projects` | Hub renders |
| `/studio` | Bootstrap ready |
| Companion `/api/v2/companion/health` | Unavailable / honest client messaging |
| Shahab `/api/shahab/runtime-status` | Client skips or soft HOST_UNSUPPORTED on public host |
| Backend `/healthz` | HEALTHY |
| CSP | `connect-src 'self'` (no loopback companion) |

## Stop condition

If any smoke fails after a Production change: execute Worker rollback first; escalate before schema changes.
