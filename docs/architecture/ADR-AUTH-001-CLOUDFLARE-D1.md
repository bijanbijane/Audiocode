# ADR-AUTH-001 — Canonical identity and entitlement authority

**Status:** Accepted  
**Date:** 2026-12-11  
**Product:** AudioCode / Avapardaz

## Context

The repository historically contained two persistence families:

1. Cloudflare Worker + D1 (deployed Staging Platform API).
2. Fastify + PostgreSQL (separate local/source Platform API runtime).

Account Dashboard and Enterprise Admin Console require a single write authority.

## Decision

**Cloudflare Worker + D1 is the sole canonical authority** for:

- account identity and session verification
- subscription and payment-ledger metadata reads
- device seats / offline license leases
- usage and sanitized error telemetry
- System Admin memberships, grant requests, and durable admin audit
- support cases, notifications, and admin incidents for the panels

## Consequences

- Browser clients call only the Cloudflare Platform API (`/api/v1/*` via `/platform-api` service binding).
- Fastify/PostgreSQL code under `backend/` is **not** used for Account/Admin panels and must not be dual-written.
- Staging deploys target `audiocode-backend-staging` + `audiocode-staging-db` only.
- Missing optional providers (checkout, email delivery, SHAHAB fleet telemetry) surface as `UNAVAILABLE`, never fabricated zeros.
