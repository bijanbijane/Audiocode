# A1 Analytics Implementation Notes

Status: **implemented in source + unit-tested**. Not staging-applied. Not production-deployed.

## Approved decisions recorded

| Decision | ADR |
|----------|-----|
| AP-D1 Workers + D1 | `docs/architecture/ADR-ANALYTICS-D1-WORKERS-D1.md` |
| AP-D2 Admin RBAC | `docs/architecture/ADR-ANALYTICS-D2-ADMIN-RBAC.md` |
| AP-D3 Migrations | `docs/architecture/ADR-ANALYTICS-D3-MIGRATIONS.md` |

## Repo-only migrations (do not apply without separate ops approval)

- `cloudflare/migrations/0005_admin_rbac.sql` — `users.role`
- `cloudflare/migrations/0006_analytics_core.sql` — observational analytics tables

## Worker APIs

- `POST /api/v1/analytics/events` — allowlisted ingest; strips private props; optional bearer
- `GET /api/v1/admin/analytics/traffic` — **ADMIN** via `users.role` after bearer auth
- `GET /api/v1/auth/me` — includes `role` (UI advisory only)

## Frontend

- Route `/admin/analytics` → `AdminAnalyticsPage`
- `AnalyticsBeacon` respects `UsageMinimization` opt-out

## Explicit non-actions

- Fastify/PostgreSQL untouched / not deprecated
- No live D1 migrate (staging or production)
- No Production Worker deploy / DNS / infra changes
- No R2, no audio/transcript persistence, no duplicated business ledgers
