---
adr: ADR-ANALYTICS-001
status: Accepted
date: 2026-12-11
approvals:
  - AP-D1: APPROVED (owner)
---

# ADR-ANALYTICS-001 — Hosted Platform & Analytics on Workers + D1

## Context

AudioCode must keep one frontend, one backend, and one Cloudflare-hosted application database. A0 and the D1–D3 decision gate established that only Cloudflare Staging Workers are live, D1 already holds platform identity/subscription/payment tables, and Fastify+PostgreSQL remains in-repo but is not the live hosted Platform path.

## Decision

- **Target architecture for Analytics and hosted Platform SoT:** Cloudflare Workers + existing AudioCode D1.
- **Fastify + PostgreSQL:** preserved; not deleted or deprecated; non-authoritative for hosted Analytics.
- **No** second database, second backend, R2, or audio/transcript persistence for Analytics.
- Operational records (`users`, `subscriptions`, `payment_*`, licenses, referrals) remain authoritative; Analytics stores observational/derived data only.

## Consequences

- Analytics migrations and APIs land in `cloudflare/` against D1.
- Feature gaps on the Worker (payment HTTP wiring, model catalog, etc.) stay tracked as Platform backlog — Analytics must not invent a second business ledger.
- Production Workers remain undeployed until separate explicit approval; A1 targets source + tests (staging apply is a separate risk gate).

## Evidence

- Decision gate: project store `audiocode-analytics-d1-d3-decision-gate.md`
- Owner approval: AP-D1 APPROVED
