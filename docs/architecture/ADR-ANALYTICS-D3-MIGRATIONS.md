---
adr: ADR-ANALYTICS-003
status: Accepted
date: 2026-12-11
approvals:
  - AP-D3: APPROVED (owner)
---

# ADR-ANALYTICS-003 — Canonical D1 Migration Sequence

## Context

A historical dual-`0003_` conflict existed between auth-lifecycle and referral SQL. On the current `main` line the conflict is already resolved in-repo: referral lives at `0004_referral_program.sql`, and auth lifecycle remains `0003_aud10_auth_lifecycle.sql`. Wrangler `migrations_dir` points at `cloudflare/migrations` (see `cloudflare/backend/wrangler.toml`).

## Decision — Canonical sequence (repo)

| Tag | File | Purpose |
|-----|------|---------|
| 0001 | `cloudflare/migrations/0001_platform_core.sql` | Users, subscriptions, payments, usage, errors |
| 0002 | `cloudflare/migrations/0002_license_seat_index.sql` | License seat index |
| 0003 | `cloudflare/migrations/0003_aud10_auth_lifecycle.sql` | JWT revocation + auth lifecycle columns |
| 0004 | `cloudflare/migrations/0004_referral_program.sql` | Referral attribution (canonical post-conflict name) |
| 0005 | `cloudflare/migrations/0005_admin_rbac.sql` | `users.role` for Admin RBAC (**A1, repo only until ops apply**) |
| 0006 | `cloudflare/migrations/0006_analytics_core.sql` | Observational analytics tables (**A1, repo only until ops apply**) |

## Rules

1. Exactly one SQL file per numeric prefix under `cloudflare/migrations/`.
2. Analytics tables start at **0005+** and must not rewrite 0001–0004.
3. Analytics DDL is **observational only** — no duplication of authoritative user/payment/subscription/license/referral business rows as SoT.
4. **Approval of this design does not authorize** applying migrations to Staging or Production. Live apply is a separate risk/compatibility gate.
5. Do not migrate live data as part of A1. Do not touch Production D1/Workers/DNS.

## Staging vs Production (verification at A1 kickoff)

- **Staging:** migrations 0001–0004 applied; analytics tables absent; 0005/0006 not applied by this change set.
- **Production:** no AudioCode Workers/D1 deployment authorized in this program’s scope.

## Evidence

- Owner approval: AP-D3 APPROVED
- Conflict resolution already on `main`: `0003_aud10_auth_lifecycle.sql` + `0004_referral_program.sql`
