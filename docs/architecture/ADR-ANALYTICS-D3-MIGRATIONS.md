---
adr: ADR-ANALYTICS-003
status: Accepted
date: 2026-12-11
approvals:
  - AP-D3: APPROVED (owner)
updated: 2026-12-11
note: Renumbered onto main after panels 0005/0006 landed first.
---

# ADR-ANALYTICS-003 — Canonical D1 Migration Sequence

## Context

Main already ships panels admin account (`0005`) and admin remediation authz (`0006`).
Analytics A1 originally proposed `0005_admin_rbac` / `0006_analytics_core`; those files are
**renumbered** to `0007` / `0008` so prefixes stay unique and Staging applies only additive DDL.

## Decision — Canonical sequence (repo)

| Tag | File | Purpose |
|-----|------|---------|
| 0001 | `cloudflare/migrations/0001_platform_core.sql` | Users, subscriptions, payments, usage, errors |
| 0002 | `cloudflare/migrations/0002_license_seat_index.sql` | License seat index |
| 0003 | `cloudflare/migrations/0003_aud10_auth_lifecycle.sql` | JWT revocation + auth lifecycle columns |
| 0004 | `cloudflare/migrations/0004_referral_program.sql` | Referral attribution |
| 0005 | `cloudflare/migrations/0005_panels_admin_account.sql` | Account profiles + `system_admin_memberships` |
| 0006 | `cloudflare/migrations/0006_admin_remediation_authz.sql` | MFA secrets, bootstrap ledger, audit head |
| 0007 | `cloudflare/migrations/0007_admin_rbac_users_role.sql` | Additive `users.role` for analytics Admin gate |
| 0008 | `cloudflare/migrations/0008_analytics_core.sql` | Observational analytics tables |

## Rules

1. Exactly one SQL file per numeric prefix under `cloudflare/migrations/`.
2. Analytics DDL must not rewrite 0001–0006 and must remain observational only.
3. Analytics Admin accepts `users.role === ADMIN` **or** an active `system_admin_memberships` row (panels RBAC).
4. Live Staging apply happens via the Staging deploy workflow migration step; Production apply is not authorized here.
5. No destructive migrations (no DROP of user/business tables).

## Evidence

- Owner approval: AP-D3 APPROVED
- Merge renumber: analytics 0005/0006 → 0007/0008 on conflict with panels migrations
