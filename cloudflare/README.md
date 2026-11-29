# AudioCode Cloudflare Platform Infrastructure

This directory contains the Cloudflare-native platform control plane. The audio
processing pipeline remains local to the user's device.

## Resource names and current state

- D1 database: `audiocode-db` — provisioned in Production.
- Backend Worker: `audiocode-backend` — Worker source, D1 routes, tests and Wrangler configuration prepared; not deployed.
- Frontend Worker: `audiocode-frontend` — Static Assets Worker, backend Service Binding, tests and Wrangler configuration prepared; not deployed.

Production D1 database ID: `44565b91-1f85-4e6c-8e58-227dc82ced47`.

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

Migration `0001_platform_core` was applied to the Production D1 database on
2026-11-29. A direct D1 catalog query confirmed the expected application tables
and indexes. The migration is additive and uses `CREATE ... IF NOT EXISTS`;
it does not drop or rewrite existing data. No application/user rows were added.

## Runtime integration gates

The current Platform API in `backend/` is Fastify/PostgreSQL and owns
registration/login, Ed25519 JWT issuance, offline license leases, payment
webhooks, and device-seat enforcement. It is not directly deployable to Workers
as-is. A Cloudflare Worker implementation must preserve the existing browser
API contract and offline-license trust boundary before traffic is routed to it.

The existing Platform API requires the production Ed25519 key pair and a
payment webhook HMAC secret. Those values are not present in the repository or
in the connected Cloudflare resources. Do not generate replacement production
keys: the existing desktop verifier and key-version lifecycle must remain
compatible. The current code also has no selected payment provider checkout
contract, so live purchases cannot be enabled by a generic webhook endpoint.

In particular:

- Do not generate or rotate the production Ed25519 license key as a shortcut.
- Do not accept client-supplied plan, price, payment status, or entitlement expiry.
- Payment checkout cannot be enabled until a payment provider and its verified
  webhook contract are configured.
- Do not expose service secrets or signing keys in Vite variables or browser
  bundles.
- Keep local ASR and all audio/file processing outside the Cloudflare boundary.
- Use Cloudflare D1 bindings and Worker service bindings for internal access;
  do not place Cloudflare API tokens in browser code or exchange them between
  the frontend, backend, and database.

The Worker entrypoints and bindings must preserve authentication, payment,
and license contracts before production traffic is routed to them. A health-only
or unauthenticated telemetry Worker is not a production-ready platform API.


## Payment provider foundation

The provider-neutral payment boundary is documented in `payment/README.md` and typed in `payment/provider-contract.ts`. No provider has been selected or enabled. The contract requires raw-body webhook verification, order reconciliation against server-owned amount/currency/plan facts, event idempotency, and atomic entitlement updates.

The existing D1 `payment_orders` and `payment_webhook_events` tables are the initial provider-neutral ledger. No provider-specific schema or Production migration is required yet. Checkout and webhook endpoints remain disabled until a concrete provider adapter, official signature contract, sandbox tests, and required Worker secrets are configured.


The provider-neutral D1 ledger implementation and its test suite live under
`payment/d1-payment-ledger.ts`. It provides pending-order creation with
per-user idempotency, validated checkout-reference persistence, exact raw-body
SHA-256 support, and atomic webhook-event/order/subscription reconciliation.
It exposes no routes and is not enabled in a Worker yet. Refund events remain
fail-closed until refund/dispute policy is approved.


## Backend Worker source foundation

A Worker-compatible backend source foundation now lives in `cloudflare/backend/`. It implements D1-backed registration/login, public-key discovery, authenticated offline-license lease issuance with atomic device-seat enforcement, allowlisted usage-event ingestion, and sanitized error reporting. It preserves the legacy scrypt password-hash format, EdDSA JWT shape, and offline-license envelope.

The Backend Worker is not deployed or connected to production traffic. Authentication and protected routes fail closed until the declared Rate Limiting binding and the existing production Ed25519 key pair, key identifier, and key version are provisioned and verified. Payment checkout/webhooks and model catalog/manifests remain unimplemented because no payment provider or model-delivery contract has been approved. The browser `PlatformApiClient` now exposes explicit methods for usage events and sanitized error reports; application-level event call sites are not yet wired. See `cloudflare/backend/README.md` for exact gates and limitations.


## Frontend Worker source foundation

Added `cloudflare/frontend/` as a static-assets Worker for the existing Vite `dist-cloudflare/` output. It routes same-origin `/platform-api/*` traffic through a Cloudflare service binding to `audiocode-backend`, preserves the browser API prefix, and applies COOP/COEP and baseline security headers.

The Worker is not deployed. The Vite build must exist before publication, and the backend service must be deployed and have its required D1, Rate Limiting, and existing Ed25519 trust-root configuration first. See `cloudflare/frontend/README.md`.


### Local-only model build guard

The Vite production build now scans the completed production output (`dist/` and `dist-cloudflare/`) and fails if recognized model-weight formats or model binaries under model/weights directories are present. The Cloudflare frontend Worker can therefore publish the application shell and ONNX Runtime WASM/MJS runtime assets without silently bundling model weights. User audio, transcripts, project files, model weights and user data remain local.


### ONNX Runtime asset-size adaptation

Cloudflare Static Assets enforces a 25 MiB per-file limit. The dedicated `npm run build:cloudflare` output gzip-compresses ONNX Runtime WASM binaries into `dist-cloudflare/`, and the frontend Worker restores the original `.wasm` URL with the correct `Content-Encoding: gzip` response header. The ordinary `npm run build` output remains unchanged for non-Cloudflare targets. This keeps the runtime browser-compatible while keeping each stored static asset under the Workers upload limit; model weights remain excluded.
