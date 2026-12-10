# LEGACY BLOCKED — AC-09-003 / ADR-002

This directory (`backend/db`) is **deprecated and blocked** as a Schema Authority.

- Canonical migrations: `/platform/migrations/0001..0007_*.sql`
- Active Compose mounts **only** `platform/migrations` into `docker-entrypoint-initdb.d`
- `DatabaseMigrationRunner.applyPendingMigrations()` refuses paths ending in `backend/db`
- Do not mount these SQL files in Docker/CI bootstrap

Historical DDL files remain for archaeology only and must not be applied to a live database alongside the canonical tree.
