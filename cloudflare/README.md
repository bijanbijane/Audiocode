# AudioCode Cloudflare Platform Infrastructure

This directory contains the Cloudflare-native platform control plane. The audio
processing pipeline remains local to the user's device.

## Current State — reconciled 2026-12-11T07:48:00Z

**Source of truth for this section:** repository Wrangler configs (`cloudflare/*/wrangler.staging.toml`, `wrangler.toml`) + AUD-11 audit readback (Cloudflare API / Staging HTTP, 2026-12-10). Re-verify with read-only API before any deploy.

| Resource | Environment | State |
|---|---|---|
| `audiocode-frontend-staging` | Staging | Worker + Static Assets (`ASSETS`) + `BACKEND` service binding — live health verified in AUD-11 |
| `audiocode-backend-staging` | Staging | Worker + Staging D1 + 4 rate limiters — live `/healthz` verified in AUD-11 |
| `audiocode-staging-db` | Staging D1 | Migrations `0001_platform_core` **and** `0002_license_seat_index` applied |
| `audiocode-db` | Production D1 | Exists; catalog showed `0001` + `0002` in AUD-11 direct SQL (API `num_tables` metadata was inconsistent — trust SQL) |
| Production AudioCode Workers | Production | **NOT OBSERVED** in connected Cloudflare account inventory |

No Production Worker/D1/secret mutation is performed by default docs or CI without explicit approval.

### ARCHIVED / HISTORICAL snapshots (do not treat as current)

> **ARCHIVED (2026-12-01 snapshot):** claimed Frontend Staging had no `ASSETS` / Static Assets and ordinary paths returned HTTP 503. **Superseded** by AUD-11 live verification that Assets are deployed.
>
> **ARCHIVED (2026-12-01 snapshot):** claimed Production D1 had only `0001_platform_core`. **Superseded** by AUD-11 direct `schema_migrations` readback showing `0001` and `0002` on Production D1 as well.

See [STAGING.md](STAGING.md) for operational runbooks. Prefer the **Current State** table above over any older narrative paragraphs below that conflict.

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

The Backend Worker is deployed only to isolated Staging. Staging authentication and protected routes are enabled with a Staging-specific Ed25519 key pair whose internal consistency and JWT issuance/verification have been runtime-verified. This does not establish compatibility with the Desktop application's trusted Root key or readiness of the original Production signing key. Payment checkout/webhooks and model catalog/manifests remain unimplemented because no payment provider or model-delivery contract has been approved. The browser `PlatformApiClient` now exposes explicit methods for usage events and sanitized error reports; application-level event call sites are not yet wired. See `cloudflare/backend/README.md` for exact gates and limitations.


## Frontend Worker source foundation

Added `cloudflare/frontend/` as a static-assets Worker for the existing Vite `dist-cloudflare/` output. It routes same-origin `/platform-api/*` traffic through a Cloudflare service binding to `audiocode-backend`, preserves the browser API prefix, and applies COOP/COEP and baseline security headers.

The Frontend Worker source is deployed only as a bootstrap in Staging; the repository's Static Assets Worker build is not yet deployed. The Vite build must exist before publication, and the backend service must be deployed and have its required D1, Rate Limiting, and Staging signing configuration first. See `cloudflare/frontend/README.md`.


### Local-only model build guard

The Vite production build now scans the completed production output (`dist/` and `dist-cloudflare/`) and fails if recognized model-weight formats or model binaries under model/weights directories are present. The Cloudflare frontend Worker can therefore publish the application shell and ONNX Runtime WASM/MJS runtime assets without silently bundling model weights. User audio, transcripts, project files, model weights and user data remain local.


### ONNX Runtime asset-size adaptation

Cloudflare Static Assets enforces a 25 MiB per-file limit. The dedicated `npm run build:cloudflare` output gzip-compresses ONNX Runtime WASM binaries into `dist-cloudflare/`, and the frontend Worker restores the original `.wasm` URL with the correct `Content-Encoding: gzip` response header. The ordinary `npm run build` output remains unchanged for non-Cloudflare targets. This keeps the runtime browser-compatible while keeping each stored static asset under the Workers upload limit; model weights remain excluded.


## Live Cloudflare account reconciliation — 2026-11-29

The connected Cloudflare account was inspected read-only after the Worker source/configuration was added. This live inventory supersedes any assumption that prepared Wrangler files imply deployed resources.

- **D1 `audiocode-db`: EXISTS in Production.** Direct SQL against the configured database ID confirmed the application schema: `users`, `subscriptions`, `payment_orders`, `payment_webhook_events`, `device_seats`, `offline_license_leases`, `usage_events`, `error_reports`, and `schema_migrations`, plus Cloudflare's internal `_cf_KV`. The D1 list endpoint reported `num_tables: 0`, which conflicts with the direct `sqlite_master` query; trust the direct catalog query for schema verification.
- **Applied migration:** `0001_platform_core` only. The live `schema_migrations` query returned that single version. `0002_license_seat_index.sql` is not applied in Production. It is an additive index migration; do not apply it to Production without the required migration authorization and release procedure.
- **Application data:** direct read-only counts returned zero rows in `users`, `subscriptions`, `usage_events`, and `offline_license_leases`. No user/account rows were created during this audit.
- **Worker inventory:** the account does not contain `audiocode-backend` or `audiocode-frontend`; exact settings/deployment lookups for both return Cloudflare 404 `This Worker does not exist on your account`. Therefore neither AudioCode Worker is deployed and there is no live Frontend → Backend Service Binding → D1 request path.
- The account does contain `englishcode-backend-dev` and `englishcode-frontend-dev`; they are separate resources for another application. The backend binds to `englishcodeapp-dev`, and the frontend service binding targets `englishcode-backend-dev`. They must not be treated as AudioCode infrastructure or repurposed.
- **Source wiring:** `cloudflare/frontend/wrangler.toml` declares the `BACKEND` Service Binding to `audiocode-backend`; its Worker forwards same-origin `/platform-api/*` requests unchanged. `cloudflare/backend/wrangler.toml` declares D1 binding `DB` to `audiocode-db` and the Rate Limiting bindings. These are source declarations only until the Workers are deployed with the expected bindings and secrets.
- **Browser integration gap:** `src/platform/PlatformApiClient.ts` implements the same-origin `/platform-api` client and contract tests exercise its routes. The primary Studio entrypoint `src/App.tsx` does not import or instantiate this client. Usage/error telemetry call sites are explicitly documented as not wired. Do not claim that the live Studio UI currently registers/logs in through the Cloudflare Worker.
- **Runtime tests:** `backend/src/cloudflare-frontend.test.ts` uses mocked Assets/Service bindings to test proxy preservation, SPA fallback, headers, WASM delivery and backend-unavailable behavior. `backend/src/cloudflare-backend.d1.test.ts` uses isolated Miniflare D1 to test database-backed lease atomicity/concurrency. These prove local contract behavior, not production Worker deployment or live binding connectivity.
- **Release status:** Cloudflare Frontend/Backend integration is **IMPLEMENTED IN SOURCE / NOT DEPLOYED / NOT LIVE-VERIFIED**. No Worker, custom domain, route, secret, or Production traffic setting was changed during this audit. Production deployment remains gated by explicit operation-specific approval, recovery/matching of the existing Ed25519 trust-root material, CPU/scrypt validation, and browser smoke tests.


## Exact-HEAD Cloudflare source validation — 2026-11-29

For main HEAD `eded0691b27e718d5cc0ae547b4d79ce4`:

- AVAPARDAZ Quality & Release Gates run [46275433407](https://github.com/bijanbijane/Audiocode/actions/runs/46275433407): COMPLETED / SUCCESS. Level 1 lint/typecheck/production build, Levels 2–4 real ONNX/WASM and regression suites, and Level 5 CEP/supply-chain checks passed. Both backend and frontend Wrangler dry-runs passed; the Cloudflare-specific static-assets build and compressed WASM budget checks passed.
- Architecture Governance run [46275433396](https://github.com/bijanbijane/Audiocode/actions/runs/46275433396): COMPLETED / SUCCESS. Typecheck, Vitest integration/quality suites, unit/reliability/fault-injection tests, E2E quality gates, production build and runtime manifest checks passed.
- Four conditional native/installer/model-provenance checks were SKIPPED by workflow conditions; they are not counted as passed.
- These are source/build/contract validations only. They do not prove deployed Workers, production secrets, live service binding, browser login, or D1 request flow.
- Live account audit remains unchanged: `audiocode-backend` and `audiocode-frontend` are absent; `audiocode-db` exists with migration `0001_platform_core` only and zero application rows in the audited tables. The Studio entrypoint does not instantiate `PlatformApiClient`.
- No Worker deployment, route/domain change, secret mutation, D1 migration, or application-data write was performed. Production activation remains blocked on the existing Ed25519 key pair/key ID/version being recovered and matched, a product-approved account/login UI integration, and operation-specific deployment approval.

## Isolated staging environment — 2026-11-29

- D1 database `audiocode-staging-db` exists independently of Production:
  - UUID: `bdfee758-d69a-4242-99bf-c27b283396b6`
  - Jurisdiction: `us`; primary region: `WNAM`; read replication: disabled.
- Migrations `0001_platform_core` and `0002_license_seat_index` were applied to this staging D1 only. A catalog read confirmed all application tables and the new active-lease index.
- A staging-only D1 write/read/delete round-trip against `schema_migrations` succeeded; a final SELECT confirmed the probe row was removed.
- Worker `audiocode-backend-staging` was created through the Cloudflare API with a D1 binding to the staging UUID and four independent staging Rate Limiting bindings. Deployment ID: `6ba71d51e2864d4abca68c3b67b60546`.
- The deployed entrypoint is deliberately a temporary health/bootstrap module (`backend/staging-bootstrap.js`). It only exposes `GET /healthz`, which performs `SELECT 1` against D1; it does not expose registration, login, license, telemetry, or user-write routes. The Worker upload API rejected the raw TypeScript backend source because it had not been compiled; no TypeScript source was deployed as JavaScript.
- Frontend Worker `audiocode-frontend-staging` is not deployed. The Cloudflare-specific static asset build succeeded in GitHub Actions, but the staging deployment workflow could not authenticate because the repository Actions secret `CLOUDFLARE_API_TOKEN` is absent/empty. No token was added or exposed.
- The bootstrap Worker's public URL is `https://audiocode-backend-staging.bijanbijane-1.workers.dev`. The connected execution environment blocks direct outbound requests to this Worker hostname, so its public HTTP health response has not been observed in this session. Deployment metadata is confirmed; runtime HTTP smoke is NOT VERIFIED.
- The full backend remains fail-closed for authentication until the existing Ed25519 key pair, key ID and key version are recovered and matched to the Desktop trust root. No substitute key was generated.
- No Production Worker, D1 database, route, domain, secret, or traffic setting was changed.

### D1 cost and quota review — 2026-11-29

Official Cloudflare D1 pricing/limits documentation (pricing last updated 2026-10-30; limits last updated 2026-11-20) states:

- Workers Free: 10 D1 databases/account, 500 MB maximum per database, 5 GB aggregate storage, 5 million rows read/day and 100,000 rows written/day.
- Workers Paid pricing page: first 100,000 databases included, 25 billion rows read/month and 50 million rows written/month included, 5 GB storage included; additional databases above 100,000 cost $0.10/month each, and storage above the included amount is $0.75/GB-month. Query overages are separately metered. The separate D1 limits page currently lists a 50,000-database maximum for Workers Paid, so Cloudflare's pricing and operational-limit pages disagree on the paid database count; treat that ceiling as unresolved.
- D1 has no compute charge while idle; query and storage usage determine billing. The staging database is small and currently has only schema/indexes plus no retained probe data.
- AudioCode-specific D1 inventory now contains one Production database and one isolated Staging database. The connected account tool did not expose the account's actual Workers billing plan or billable aggregate usage; account-wide database count is not reported here. Therefore account-specific plan/usage billing is NOT VERIFIED. Do not interpret this as a billing-plan confirmation.

References: https://developers.cloudflare.com/d1/platform/pricing/ and https://developers.cloudflare.com/d1/platform/limits/.

### Full staging backend deployment — 2026-11-29 update

The earlier bootstrap Worker deployment (`6ba71d51e2864d4abca68c3b67b60546`) has been superseded by the full compiled Cloudflare backend bundle.

- Worker: `audiocode-backend-staging`
- Current deployment ID: `782a31294d9648b8bfc8de79e28f5c88`
- Worker version tag: `10561c6e793c45f2a025d13e961f3aad`
- Source: Wrangler-compiled `cloudflare/backend/src/index.ts` from feature branch commit `85e54276aab20932df9516258592e7cbc48e875b`; compiled bundle was uploaded through the authorized Cloudflare connector.
- Runtime: `2026-11-29`; standard usage model; observability enabled; invocation logs disabled.
- Bindings confirmed by settings readback: staging D1 `DB` plus `AUTH_RATE_LIMITER`, `USAGE_RATE_LIMITER`, `ERROR_RATE_LIMITER`, and `LICENSE_RATE_LIMITER` namespaces `20261129011`–`20261129014`.
- The deployed Worker now includes the full API routes, D1 readiness health endpoint, and `GET /api/v1/auth/me`. The bootstrap-only module is no longer the active deployed entrypoint.
- No Ed25519 secret/config bindings are present. Registration/login remain fail-closed with `PLATFORM_SIGNING_NOT_CONFIGURED`; no replacement key was generated.
- GitHub Actions run `46293200997` passed frozen Bun install, root TypeScript check, static asset build, both Wrangler dry-runs, and bundle export. Its actual Wrangler deploy steps were skipped because `CLOUDFLARE_API_TOKEN` is empty; the full backend was uploaded separately through the connected Cloudflare API.
- A follow-up GitHub-runner HTTP smoke test is being added to verify `/healthz`, missing-token 401, and fail-closed registration 503. Until that run passes, runtime HTTP health is NOT VERIFIED.
- Frontend Worker `audiocode-frontend-staging` remains undeployed; the dry-run confirms its 65-file asset bundle and Service Binding target, but no live browser → frontend Worker → backend → D1 request has been verified.

### Live staging backend smoke result — 2026-11-29

- The first HTTP smoke (run `46293546534`, attempt 1) reached an older active Worker version that did not yet include the D1-readiness response field; it failed as expected and exposed a stale-version deployment race.
- Re-uploaded the exact Wrangler-compiled backend bundle from branch commit `6e71642b0eeb0087101175d08af0e656b276d00f` through the Cloudflare connector. Current active version ID: `92645213-23a9-4a8e-be44-95dfe92fb274` (version 4); active deployment ID: `72830084-25e6-4e95-89f7-6d5037886c3d`, 100% traffic.
- GitHub Actions run `46293546534`, attempt 2, SUCCESS. From the GitHub runner, live `GET /healthz` returned `service=audiocode-backend`, `status=ok`, `database=connected`; this confirms the active Worker executed a real `SELECT 1` through its staging D1 binding.
- The same smoke verified missing bearer token is rejected with HTTP 401 and registration without the original Ed25519 signing material fails closed with HTTP 503. No user row was inserted; post-smoke D1 count for `users` is 0.
- The workflow's actual Wrangler deploy steps were skipped because `CLOUDFLARE_API_TOKEN` is empty. The active backend was deployed through the connected Cloudflare API after Wrangler compiled the bundle. The frontend deploy step was also skipped; frontend Worker remains NOT DEPLOYED.
- Current backend runtime status: COMPLETED_AND_VERIFIED for Worker deployment, D1 read health, missing-token rejection, and fail-closed signing-key guard. Successful registration/login and live account lookup remain BLOCKED until the original Ed25519 key material is recovered. Frontend → Backend live integration remains NOT VERIFIED.

### Native Workers Builds fallback assessment — 2026-11-29

- Cloudflare Workers Builds account limit readback: `has_reached_build_minutes_limit=false`; refresh at `2026-11-30T23:59:59.999Z`.
- Created a repository connection for this official repository only: `ca8a59ed-a956-48a4-9221-b63aca7e8518` (`github`, repo ID `1460497848`, owner ID `338238765`). No build trigger or build configuration was created.
- The Workers Builds API requires a dedicated build token and its associated Cloudflare API token ID. The connected Cloudflare identity did not expose a token ID/secret, and GitHub Actions `CLOUDFLARE_API_TOKEN` is empty. No existing build token belonging to another application was reused; no broad account-level API token was created.
- Therefore native Workers Builds cannot yet deploy the frontend without a dedicated, least-privilege deployment credential. The repository connection is present but inactive; no automatic builds are configured.


## Live Staging verification — 2026-12-03

See [STAGING.md](STAGING.md) for exact Worker version IDs, D1 state, runtime evidence, token permission requirements, and the remaining Frontend deployment blocker. The previous 2026-12-01 snapshot is historical; current Backend signing and API smoke checks now pass, while Frontend static asset serving remains HTTP 503.
