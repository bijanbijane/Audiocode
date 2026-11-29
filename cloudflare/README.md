# AudioCode Cloudflare Platform Infrastructure

This directory contains the Cloudflare-native platform control plane. The audio
processing pipeline remains local to the user's device.

## Resource names

- D1 database: `audiocode-db`
- Backend Worker: `audiocode-backend`
- Frontend Worker: `audiocode-frontend`

## Data boundary

D1 is limited to account identity, subscription entitlements, payment ledger
metadata, device license metadata, aggregate usage events, and minimized error
reports. Do not add audio bytes, transcripts, project documents, model weights,
rendered output, filesystem paths, or raw machine identifiers to this database.

Usage events are allow-listed and idempotent. Error reports must be scrubbed
before insertion; do not store raw stack traces, user content, credentials, or
local paths.

## Migration

The initial schema is `migrations/0001_platform_core.sql`. It is intentionally
SQLite/D1-compatible and does not use PostgreSQL extensions, UUID functions,
or PostgreSQL-specific timestamp/interval syntax.

The production D1 database is provisioned separately. Apply this migration only
after the SQL has been reviewed against the exact D1 database and verify the
resulting tables and indexes. The schema is additive and uses
`CREATE ... IF NOT EXISTS`; it does not drop or rewrite existing data.

## Runtime integration gates

The current Platform API in `backend/` is Fastify/PostgreSQL and owns
registration/login, Ed25519 JWT issuance, offline license leases, payment
webhooks, and device-seat enforcement. It is not directly deployable to Workers
as-is. A Cloudflare Worker implementation must preserve the existing browser
API contract and offline-license trust boundary before traffic is routed to it.

In particular:

- Do not generate or rotate the production Ed25519 license key as a shortcut.
- Do not accept client-supplied plan, price, payment status, or entitlement expiry.
- Payment checkout cannot be enabled until a payment provider and its verified
  webhook contract are configured.
- Do not expose service secrets or signing keys in Vite variables or browser
  bundles.
- Keep local ASR and all audio/file processing outside the Cloudflare boundary.

The Worker entrypoints and bindings are added only when their authentication,
payment, and license contracts can be validated. A health-only or unauthenticated
telemetry Worker must not be treated as a production-ready platform API.
