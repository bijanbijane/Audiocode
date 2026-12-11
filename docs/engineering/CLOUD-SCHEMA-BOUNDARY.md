# Cloud Schema Boundary (AC-09-002 Path B)

**Decision:** Hard Boundary Enforcement (Path B) — physical split of Research/Data Factory DBs may follow later.

## Ownership

| Schema | Location | Allowed data |
| --- | --- | --- |
| Account / Billing / Referral / minimal usage | Cloudflare D1 | identity, entitlements, orders, webhooks, referral, allowlisted counters |
| Platform commercial + research DDL | `platform/migrations` (PostgreSQL) | control-plane + **Research/Data Factory only** — not Studio user content |
| Studio user content | IndexedDB + OPFS on device | Audio, Transcript, Project, Paths |

## Enforcement

1. `CloudContentBoundary.assertNoUserContentEgress` denylist on Studio→Cloud payloads.
2. CI/unit tests reject R2/S3 user-audio bindings.
3. Studio routes must not write Recording/Artifact/Transcript tables.
4. Data Factory / speech tables are **Research-only** environments — not wired from Studio App routes.

## Explicit non-goals

- No R2/S3 for user audio.
- No uploading Project/Audio/Transcript to D1 or PostgreSQL from Studio.
