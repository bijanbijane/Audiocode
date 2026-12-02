# AudioCode Cloudflare Backend Worker

Status: full Worker source is deployed and smoke-verified in isolated Staging (`audiocode-backend-staging` → Staging D1); not deployed to Production. A dedicated Staging Ed25519 key pair is provisioned and its internal match, registration/login, JWT signature verification, and authenticated `/auth/me` are runtime-verified. Compatibility with the Desktop trusted Root key and the original Production signing key remains unverified; the Staging key must not be used as a Production trust root.

## Implemented in this increment

- Native Worker fetch entrypoint; no Fastify listener or PostgreSQL driver.
- D1-backed registration and login using the existing users table.
- Authenticated usage-event ingestion with an allowlisted event taxonomy and idempotent event keys.
- Authenticated error reporting with strict field allowlists and sanitized metadata only; no raw stack traces, audio, transcripts, or project content.
- Legacy password compatibility: 16-byte random salt, scrypt N=16384/r=8/p=1, 64-byte derived key, stored as saltHex:keyHex.
- Legacy EdDSA JWT header and claims: alg=EdDSA, typ=JWT, sub, email, iat, exp.
- Bearer-token verification validates the Ed25519 signature, JWT type/algorithm, bounded subject/email, required integer `iat`/`exp`, optional integer `nbf`, and temporal consistency. Every protected request also checks the account's current D1 status; suspended or inactive accounts lose API access immediately instead of retaining access until token expiry. This is account-level invalidation only: there is no individual-token logout/revocation or refresh-token flow yet, so otherwise-active accounts retain each token until its configured expiry.
- Public-key discovery validates the configured Ed25519 private/public key pair before returning SPKI, key ID and version.
- Accepts direct API paths and the existing /platform-api prefix.
- Auth endpoints fail closed unless a Cloudflare Rate Limiting binding is configured. Login is throttled independently by source IP and by a SHA-256 digest of the normalized email, reducing distributed password-guessing against a single account without placing raw email addresses in rate-limit keys.
- Health endpoint exposes no secrets or account data.
- JSON request bodies are streamed with an 8 KiB hard cap; oversized or malformed UTF-8 bodies are rejected before D1 writes.
- Registration and login accept only `email` and `password`; email values are bounded to 254 characters. Offline-license requests accept only the documented identity-compatibility, device-fingerprint, and optional display-name fields; unknown properties and display names over 128 characters are rejected before D1 writes.
- Protected `POST /api/v1/license/lease` verifies the existing EdDSA JWT, binds ownership to its `sub`, validates the SHA-256 device fingerprint, and issues the legacy-compatible Ed25519 offline-license envelope.
- Device-seat enforcement, oldest-device eviction, seat upsert, and lease insertion execute in one D1 `batch()` transaction. Paid offline entitlement ends at the subscription's `current_period_end`, matching the existing PostgreSQL implementation; `offline_grace_hours` does not truncate already-paid access.
- The lease envelope preserves the exact legacy field set and signing input: base64(JSON payload) signed as UTF-8 bytes, with both base64 and hex signature representations.

## Production publication requirements (not Staging)

The following bindings and signing material describe a future Production publication only; they are not the active Staging configuration. Staging uses `audiocode-staging-db` (`bdfee758-d69a-4242-99bf-c27b283396b6`) and a Staging-specific Ed25519 key pair. Desktop Trust Root compatibility for that Staging key remains unverified.

Production D1 binding `DB` must point to `audiocode-db` (existing Production database ID: 44565b91-1f85-4e6c-8e58-227dc82ced47).

The Wrangler configuration declares the `AUTH_RATE_LIMITER` binding (10 checks per 60 seconds per route/IP key). The binding is approximate and location-local, intended as abuse mitigation rather than strict quota enforcement. The Worker fails closed with 503 if the binding is unavailable.

Provision these values only through Worker Secrets/Vars:
- ED25519_PRIVATE_KEY_PEM — existing production private key.
- ED25519_PUBLIC_KEY_PEM — matching existing public key.
- ED25519_KEY_ID — existing key identifier.
- ED25519_KEY_VERSION — existing key version; default is 1 but must be confirmed against desktop trust root.
- ACCESS_TOKEN_TTL_SECONDS — optional; defaults to 3600.

Do not generate, rotate or substitute the production signing key. If the existing key material and identifier cannot be recovered and matched, the Worker must not issue JWTs or license envelopes.

## Deliberate limitations

Implemented routes: GET /healthz, GET /api/v1/crypto/public-key, POST /api/v1/auth/register, POST /api/v1/auth/login, POST /api/v1/license/lease, POST /api/v1/usage/events, POST /api/v1/errors/report.

Not implemented: separate /api/v1/license/enforce-device-seat route, license sync/revocation, model catalog/manifests, payment routes, and any provider-specific checkout/webhook integration. Unknown routes return 404; nothing is proxied to the legacy API.

The D1 schema already has explicit `revoked_at` and `expires_at` lease columns; the Worker maps the legacy boolean revocation state to `revoked_at IS NULL` and legacy paid offline expiry to `expires_at = subscriptions.current_period_end`. The additive `0002_license_seat_index.sql` migration adds only a query index; it does not rewrite data. The legacy PostgreSQL `offline_grace_hours` field is not used to shorten paid offline entitlement, so no speculative default is added to D1. The migration has not been applied to Production.

The Worker imports `node:crypto`. Its Production compatibility date is 2026-11-29, which enables Node.js compatibility by default in Cloudflare Workers; no explicit compatibility flag is needed for that date. The Miniflare runtime test uses an earlier supported date with `nodejs_compat` explicitly enabled. See https://developers.cloudflare.com/workers/runtime-apis/nodejs/. The Rate Limiting binding is configured in Wrangler; Cloudflare documents these limits as approximate and local to each Cloudflare location, not strict global quotas. Unit tests use a structural D1 fake. The separate `backend/src/cloudflare-backend.d1.test.ts` suite runs against Miniflare/workerd's local D1 emulator and verifies concurrent lease issuance, oldest-device eviction, tier downgrade retention, and full batch rollback. These tests do not prove production signing-key provisioning or production CPU latency. Worker CPU limits and scrypt latency must be validated on the actual account before public authentication is enabled.


## Atomic lease issuance design

The Worker uses one D1 `batch()` call for the entire seat/lease state transition:

1. Count distinct active lease devices for the authenticated account and derive the maximum from the database-backed subscription tier (FREE_TRIAL=1, PRO_MONTHLY=2, PRO_ANNUAL=3, STUDIO_ENTERPRISE=10).
2. If a new device exceeds the limit, revoke the oldest distinct device leases first; a known current device is retained during a tier downgrade.
3. Mark corresponding `device_seats` rows revoked and upsert the current device.
4. Insert the new lease, expiring at the active subscription's paid-period end.
5. Read the inserted lease before the batch commits; sign the payload only after the batch succeeds.

D1 documents batches as sequential SQL transactions with all-or-nothing rollback if a statement fails. That guarantee supports atomicity of the state transition; it does not replace the required D1/workerd concurrency integration test. See https://developers.cloudflare.com/d1/worker-api/d1-database/.

The structural unit tests verify request validation, envelope compatibility, and batch construction. The separate Miniflare/workerd D1 integration suite executes the SQL against an isolated local D1 emulator and verifies concurrent lease issuance, seat eviction, downgrade retention, and transaction rollback. Production signing-key provisioning, Rate Limiting configuration, and CPU/scrypt latency remain deployment gates.


## Privacy-scoped telemetry

- `POST /api/v1/usage/events` accepts only the five schema allowlisted event types, an idempotency key, bounded quantity/duration, app version, and platform. Reuse of an idempotency key with identical facts is a no-op; reuse with different facts returns 409.
- `POST /api/v1/errors/report` accepts only an error code, component, severity, app version, and platform. The Worker generates the stored message and SHA-256 fingerprint itself.
- Both endpoints derive user identity from the verified JWT subject and require an ACTIVE account.
- Arbitrary fields are rejected. Raw error messages, stack traces, file paths, audio, transcripts, project names, model files, and user content are never stored by these routes.
- All authentication and protected routes require the `AUTH_RATE_LIMITER` binding. Registration/login are keyed by Cloudflare client IP; license, usage, and error-report routes are keyed by authenticated user ID to avoid throttling unrelated users behind a shared IP. Exceeded limits return 429; a missing or failing binding returns 503.

## Staging bootstrap deployment — 2026-11-29

A separate Worker named `audiocode-backend-staging` is deployed with the isolated D1 binding `audiocode-staging-db` and four staging-only rate-limit bindings. Deployment ID: `6ba71d51e2864d4abca68c3b67b60546`.

The current deployed module is `staging-bootstrap.js`, not this full TypeScript backend. It exposes only `GET /healthz` and runs `SELECT 1` through the D1 binding. It intentionally does not expose authentication or data-write routes. The full `src/index.ts` could not be uploaded directly because Cloudflare's module upload endpoint requires compiled JavaScript; Wrangler is the supported build/deploy path.

The branch-scoped staging workflow successfully installed the frozen Bun lock, passed `npm run lint`, and built `dist-cloudflare/`. Deployment stopped because `CLOUDFLARE_API_TOKEN` was empty in GitHub Actions. Do not infer a deployed full backend from the bootstrap Worker or Wrangler configuration.

## Authenticated account identity endpoint

Both the Fastify/PostgreSQL auth service and Cloudflare Worker/D1 source now expose `GET /api/v1/auth/me`. It requires a valid bearer EdDSA JWT, rechecks the user's active status against the database, and returns only `userId`, `email`, and `status`. Password hashes, signing material and billing internals are never returned.

The browser's account menu stores the access token only in tab-scoped `sessionStorage`, validates JWT subject and expiry on restore, and clears it on expiry or 401. Logout currently clears only this tab's client-side session; the stateless JWT can remain valid until its one-hour maximum expiry. There is no server-side revocation endpoint yet. Session storage remains JavaScript-readable and is not an HttpOnly-cookie boundary.

### Full Worker deployment update — 2026-11-29

The temporary bootstrap entrypoint was superseded. Current `audiocode-backend-staging` deployment ID is `782a31294d9648b8bfc8de79e28f5c88`, version tag `10561c6e793c45f2a025d13e961f3aad`. It runs the Wrangler-compiled full `src/index.ts` bundle from branch commit `85e54276aab20932df9516258592e7cbc48e875b`, with the isolated staging D1 and all four staging Rate Limiting bindings. The `/healthz` route performs a real D1 `SELECT 1`.

No Ed25519 signing-key bindings are provisioned on this staging Worker. Registration and login must remain fail-closed; do not use substitute signing keys. A GitHub-runner HTTP smoke test is pending. The previous bootstrap deployment ID `6ba71d51e2864d4abca68c3b67b60546` is historical and is not the active Worker version.

### Live staging runtime verification

The active staging version is `92645213-23a9-4a8e-be44-95dfe92fb274` (version 4), deployment `72830084-25e6-4e95-89f7-6d5037886c3d`, at 100% traffic. It was compiled by Wrangler from branch commit `6e71642b0eeb0087101175d08af0e656b276d00f` and uploaded via the authorized Cloudflare connector.

GitHub Actions run `46293546534`, attempt 2, passed the live HTTP smoke:
- `GET /healthz` returned `status=ok` and `database=connected` after executing D1 `SELECT 1`.
- `GET /api/v1/auth/me` without a bearer token returned HTTP 401.
- `POST /api/v1/auth/register` without the original signing key returned HTTP 503 (`PLATFORM_SIGNING_NOT_CONFIGURED`) before any user row was written.
- D1 `users` count after the smoke remained zero.

The first smoke attempt had reached a stale older Worker version and failed; version 4 was uploaded from the exact compiled bundle and the rerun passed. The full frontend Worker is still not deployed because GitHub Actions has no `CLOUDFLARE_API_TOKEN`; frontend Wrangler dry-run and asset build passed, but no live browser-to-backend request exists yet.


## Live Staging verification — 2026-12-03

Backend version 9 is active. The five secret names listed above are configured in Cloudflare; secret values are not read or logged. The runtime public-key endpoint reports a Staging key ID/version and invokes `signingKeys()`, which derives the public key from the private key and timing-safely compares it with the configured public key. A GitHub Actions smoke test passed health/D1, registration, login, JWT signature verification, and authenticated `/auth/me`. A temporary synthetic test account was deleted immediately after the run; all Staging D1 application-table counts returned to zero. See `../STAGING.md` for the run ID and complete evidence.
