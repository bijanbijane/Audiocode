---
adr: ADR-ANALYTICS-002
status: Accepted
date: 2026-12-11
approvals:
  - AP-D2: APPROVED (owner)
---

# ADR-ANALYTICS-002 — Backend-Enforced Admin RBAC

## Context

JWT access tokens are Ed25519-signed with `{ sub, typ: "access", iat, exp }` — they carry **no** admin claim. Frontend route guards alone cannot authorize admin analytics. Existing identity is `users` in D1 with bearer validation via `authenticateBearer`.

## Decision

- Enforce Admin RBAC **in the Worker** after successful bearer authentication.
- Source of truth: `users.role` in D1 (`USER` | `ADMIN`), default `USER`.
- Do **not** put admin privileges in the JWT claim set.
- Do **not** invent a parallel allowlist that bypasses identity.
- Admin promotion is an **operational D1 update** (staging/prod apply of role changes requires separate ops approval); application code only checks `role = 'ADMIN'`.

## Enforcement contract

1. Validate bearer → resolve `user_id`.
2. Load `users.role` for that id.
3. If missing user, suspended, or `role != 'ADMIN'` → **403**.
4. Only then serve `/admin/analytics*` and other admin-only handlers.

## Consequences

- Migration `0005_admin_rbac.sql` adds `users.role`.
- `GET /auth/me` may expose `role` for UI gating; UI gating is advisory only.
- Regression tests must cover non-admin 403 and admin 200 paths.

## Evidence

- Owner approval: AP-D2 APPROVED
- Identity entrypoints: `cloudflare/backend/src/index.ts` (`authenticateBearer`, `/auth/me`)
