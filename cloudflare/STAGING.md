# AudioCode Cloudflare staging

The Staging environment is isolated from Production and uses explicit config files.
Never deploy the default configs for Staging: `cloudflare/backend/wrangler.toml`
binds the Production D1 database and `cloudflare/frontend/wrangler.toml`
binds the Production backend Worker. This summary is the current live state;
dated snapshots below are historical unless explicitly superseded.

## Latest verified live Staging state — 2026-12-11T20:21Z (merge-all + Engine III beb02e9)

**Generated:** 2026-12-11T20:22Z  
**Git SHA (deployed):** `1a5d3aedd5d1dbe6634c6a029f5234a185b2116b` (`main` tip; includes Engine III `beb02e9`)  
**Workflow:** https://github.com/bijanbijane/Audiocode/actions/runs/48867558699  
**Release manifest `gitSha`:** `1a5d3aedd5d1dbe6634c6a029f5234a185b2116b`  
**Build ID:** `avp-20261211T202009Z-web`  
**Freshness:** `EXACT_MAIN_MATCH` (`node scripts/check-staging-freshness.mjs`)

| Worker | Version ID | URL |
|---|---|---|
| `audiocode-frontend-staging` | `d15fb081-c737-4501-863d-95ca9b53fb2c` | https://audiocode-frontend-staging.bijanbijane-1.workers.dev |
| `audiocode-backend-staging` | `ad2f20f1-e5e0-40fe-a4f0-9f0c362bfaea` | https://audiocode-backend-staging.bijanbijane-1.workers.dev |

### Smoke matrix (live)

| Probe | Result |
|---|---|
| Frontend `/healthz` | HEALTHY |
| Backend `/healthz` | HEALTHY + `database: connected` |
| `release-manifest.json` `gitSha` | matches `main` tip `1a5d3ae` |
| Workflow smoke FE→BE binding | PASS (`/platform-api/api/v1/auth/me` → 401) |
| Merged feature set | Shahab storage resilience + capability copy; Engine III through `beb02e9`; HAMTA browser-stub E2E harden |

**Production:** not deployed. See `PRODUCTION-READINESS/AUDIT/FINAL-PRODUCTION-READINESS-REPORT.md`.

### Prior tip note — 2026-12-11T20:19Z (code tip `2f2f3d3`)

- Tip `2f2f3d3` (workflow `48867221917`, BE `e5e5a21d-8f3a-49cd-a135-801018f8aee4`, FE `00c9a5c3-ebb0-48b0-a822-f065cfe23899`) shipped Engine III through `3b78e2f` before `beb02e9` landed; superseded by `1a5d3ae`.

### Prior tip note — 2026-12-11T19:17Z (HAMTA stubs / docs `90ba43a`)

- Tip `90ba43aeb3f2960b8138a11d906938ef59de4cb7` (workflow `48856397673`) and earlier `3077114` stubs notes superseded.

## Remediation branch note — 2026-12-11 (audit roadmap)

- Branch: `cursor/audit-roadmap-execution-faa3` merged via PR #19; later superseded by tip `3077114` above.
- Staging Worker observability remains configured in `wrangler.staging.toml` (`observability.enabled = true`).
- Companion `/api/v2/companion/*` continues to 404 on Staging by design (no cloud audio proxy).

## AUD-14 Staging freshness gate (AC-14-013)

- Policy: `docs/ops/STAGING_FRESHNESS_POLICY.md` + `docs/ops/staging-freshness-allowlist.json`
- Check: `node scripts/check-staging-freshness.mjs --expected <mainSha> --deployed <manifest.gitSha>`
- **Do not claim** that Staging proves current-main SEO unless `gitSha` matches exact
  current-main or an approved release-candidate SHA.
- Layers must be reported separately: source audited ≠ artifact deployed ≠ Production deployed.

## Account + Admin panels (Cloudflare-only)

- SPA routes: `/account/*`, `/admin/*` (Frontend Worker HTML allowlist)
- Platform APIs: `/api/v1/account/*`, `/api/v1/admin/*` on Backend Worker + D1
- Authority: ADR-AUTH-001 Worker+D1 only (no Fastify/Postgres dual-write)
- D1 migration: `0005_panels_admin_account`
- D1 migration (Admin remediation): `0006_admin_remediation_authz` (MFA secrets, bootstrap ledger, audit head) — apply on next Staging backend deploy; see `docs/ops/ADMIN-PANEL-REMEDIATION-CLOSURE-2026-12-11.md`
- Super Admin bootstrap: Worker secret/var `SYSTEM_ADMIN_BOOTSTRAP_EMAILS` + one-time `POST /api/v1/auth/admin/bootstrap` (no GET side-effect); Admin APIs require verified email + MFA for SUPER_ADMIN
- Production Workers / Production D1: not modified by panel Staging deploys

## Latest verified live Staging state — 2026-12-11 (ORT WASM Worker decompress)

### Defect

Public `/ort/*.wasm` returned HTTP 200 + `application/wasm`, but after ordinary
Fetch decoding the body still began with GZIP (`1f8b`) instead of WASM
(`0061736d`), so `WebAssembly.compile()` failed. Root cause: Vite stores
precompressed `.wasm.gz` and the Worker re-labeled/forwarded without a single
deterministic gunzip + magic validation path.

### Fix (mandate P0 contract)

- Fetch `*.wasm.gz` from ASSETS with `Accept-Encoding: identity`
- Gunzip once in the Frontend Worker under size limits
- Fail closed unless magic `00 61 73 6d` (+ digest when release metadata exists)
- Return raw `application/wasm` with **no** `Content-Encoding`
- Additive release-manifest `ortRuntimeAssets`, SW magic/release cache identity,
  `WASM_*` / `STORAGE_*` taxonomy, persist≠OPFS clarity

### Deploy provenance

- Exact `origin/main` SHA: `9173050ab548a10568eca4ae93745b2f15bd904f`
- Build ID: `avp-20261211T171441Z-web`
- GitHub Actions run (push to `main`): `48833904124` — success
- Frontend release-manifest `gitSha`: `9173050ab548a10568eca4ae93745b2f15bd904f`
- Branch: `cursor/wasm-runtime-remediation-9baa` merged to `main`
- Live `/ort/*.wasm`: magic `0061736d`, `Content-Type: application/wasm`, no Content-Encoding (curl)
- Chromium: `WebAssembly.compile` PASSED for threaded + jsep; disposable OPFS PASSED
- InferenceSession / local Persian ASR: UNAVAILABLE (model install not executed this run)
- Production Workers / Production D1 / DNS / R2: not modified

## Previous verified live Staging state — 2026-12-11 (admin remediation)

### Deploy provenance

- Exact `origin/main` SHA: `0b6a65890c66b968bd92e356e824002895a9fc37`
- Build ID: `avp-20261211T153220Z-web`
- GitHub Actions run (push to `main`): `48814298797` — success
- Frontend release-manifest `gitSha`: `0b6a65890c66b968bd92e356e824002895a9fc37`
- D1 `audiocode-staging-db` migrations include `0005_panels_admin_account` + `0006_admin_remediation_authz` (applied by deploy workflow)
- Production Workers / Production D1 / DNS / R2: not modified

### Runtime verification (2026-12-11 admin remediation)

- FE `/healthz` 200; BE `/healthz` `database=connected`
- FE `/admin` SPA HTML 200; FE `/admin/not-a-real-page` genuine HTML **404**
- FE response includes staged HSTS `max-age=86400; includeSubDomains` (no preload) + `X-Robots-Tag: noindex, nofollow`
- Unauthenticated `/api/v1/admin/overview` → 401
- Automation: `.github/workflows/audiocode-staging-deploy.yml` on `push` to `main`

## Previous verified live Staging state — 2026-12-11 (panels)

### Deploy provenance

- Exact `origin/main` SHA: `c978fa3286f2265f62f25c3d4d49cb5a50e11f2e`
- Build ID: `avp-20261211T132024Z-web` (`gitRef` from release manifest)
- GitHub Actions run (push to `main` / merge PR #18): `48790910092` — success
- Frontend release-manifest `gitSha`: `c978fa3286f2265f62f25c3d4d49cb5a50e11f2e`
- D1 `audiocode-staging-db` migrations include `0005_panels_admin_account`
- Production Workers / Production D1 / DNS / R2: not modified

### Runtime verification (2026-12-11 panels)

- FE `/healthz` 200; BE `/healthz` `database=connected`
- FE `/account`, `/account/devices`, `/admin` return SPA HTML 200
- Unauthenticated `/api/v1/account/overview` and `/api/v1/admin/overview` → 401
- FE `/platform-api/api/v1/account/overview` → 401 via service binding
- Automation: `.github/workflows/audiocode-staging-deploy.yml` triggers on `push` to `main`

## Previous verified live Staging state — 2026-12-11

### Deploy provenance

- Exact `origin/main` SHA: `a28622a9b144c87f355723e932e32756360e2846`
- Build ID: `avp-20261211T103001Z-web` (`dirtyState=false`, `gitRef=main`)
- GitHub Actions run (push to `main`): `48764097871` — success
- Backend Worker `audiocode-backend-staging`: version `f2c80642-ae65-4f6a-8d0b-cf4dbfa06114`,
  deployment `ff87fdb4-8d34-4f2e-a4ec-334ae04db296`
- Frontend Worker `audiocode-frontend-staging`: version `c8115cbe-dc04-443d-a6bd-d96f70d9faf1`,
  deployment `95d7dcd1-fadf-4db6-95f5-f3b518e08cdf`
- Annotation: `audiocode@a28622a9b144 build=avp-20261211T103001Z-web`
- D1 `audiocode-staging-db` migrations in `schema_migrations`: `0001`…`0004`
  (Wrangler `d1_migrations` synced via `scripts/sync-staging-d1-migration-ledger.mjs`)
- Production Workers / Production D1 / DNS / R2: not modified

### Runtime verification (2026-12-11)

- FE root + `/healthz` + `/release-manifest.json` + main JS + `/ort/*.wasm` HTTP 200
- BE `/healthz` `database=connected`; unauthenticated `/api/v1/auth/me` → 401
- FE `/platform-api/*` Service Binding path → BE (auth 401, public-key 200)
- Register/login/session/profile probe PASS; license fail-closed 403; no audio upload route
- Automation: `.github/workflows/audiocode-staging-deploy.yml` triggers on `push` to `main`

## Historical snapshot — 2026-12-04 (superseded)

### Frontend deployment

- `audiocode-frontend-staging` was deployed from the isolated local branch
  `fix/staging-release-recovery-20261204`, commit
  `6022e37e528085c55dd7ed9efac8d58330eac954` (not pushed to GitHub).
- Active Worker version ID: `068e2104-eb8f-48d0-9e43-019aec3a4065`.
- Build ID: `avp-20261204T141257Z-web`; main bundle:
  `/assets/index-C59iPqdO.js`.
- Static asset manifest: 60 application assets, 33,631,826 bytes.
  Both `ASSETS` and `BACKEND` bindings were confirmed in Wrangler's deploy
  output.
- Live smoke checks passed: frontend root HTTP 200, `/healthz` HTTP 200,
  `release-manifest.json` HTTP 200, main JavaScript HTTP 200, and the ONNX
  Runtime WASM route HTTP 200 with `Content-Type: application/wasm` and
  `Content-Encoding: gzip`.
- Live Backend `/healthz` returned HTTP 200 with
  `status=ok,database=connected`. Backend Worker and Staging D1 were not
  redeployed or modified during this frontend-only deployment.
- Chromium E2E against the live Staging URL passed audio ingestion, waveform /
  transport, and transcript / honest-ASR-unavailability scenarios (3/3).
  Local Chromium E2E passed startup, audio ingestion, waveform / transport,
  and transcript scenarios (4/4).

### Source and deployment boundary

- The release branch is based on `origin/main` source SHA
  `0604e57c06b5f9147980a9d59adfa290c48ca25f` plus the compatibility recovery
  and the isolated Staging regression fixes. The original primary worktree
  and its untracked user files were left unchanged.
- Deployment was performed directly with the local Wrangler OAuth session;
  no Cloudflare API token was added to GitHub. The deployment targeted only
  `audiocode-frontend-staging`.
- Production Workers, Production D1, routes, custom domains, DNS, and secrets
  were not changed. The Backend Worker was not redeployed.

### Verification caveat

- TypeScript, lint, Cloudflare asset build, both Wrangler dry-runs, Backend
  contract tests (21/21), Platform separation tests (36/36), Vitest (139/139),
  local Chromium E2E (4/4), and live Staging E2E (3/3) passed.
- The full Node unit suite was rerun with a verified native macOS arm64
  `ffprobe` binary supplied through `FFPROBE_BINARY_PATH`: 1,021 tests,
  998 passed, 23 skipped, 0 failed. The CORE-02 real multi-format decode test
  passed against WAV, MP3, FLAC, OGG, M4A, and WebM.
- The repository dependency remains unchanged: upstream `ffprobe-static@3.1.0`
  resolves on this Apple Silicon host to a `darwin/arm64` path whose binary is
  actually x86_64. The native arm64 test binary was obtained from the
  `@w6s/ffprobe-static@3.1.1` compatibility fork, checked against its published
  SHA-256 build metadata, and used only from a temporary directory. No package,
  lockfile, or production runtime dependency was changed. A durable dependency
  replacement still requires a separate compatibility and license review.

## Backend staging

- Config: `cloudflare/backend/wrangler.staging.toml`
- Worker: `audiocode-backend-staging`; active version 9:
  `328fd62a-2ccd-4132-89e7-0c0b801c7ab0`.
- D1: `audiocode-staging-db`
  (`bdfee758-d69a-4242-99bf-c27b283396b6`); migrations
  `0001_platform_core` and `0002_license_seat_index` are applied.
- Four Staging Rate Limiting bindings are present.
- Five secret names are configured: `ED25519_PRIVATE_KEY_PEM`,
  `ED25519_PUBLIC_KEY_PEM`, `ED25519_KEY_ID`,
  `ED25519_KEY_VERSION`, and `ACCESS_TOKEN_TTL_SECONDS`.
  Secret values were not read or logged.
- Runtime checks passed for Backend health/D1, public-key discovery,
  key-pair self-consistency, registration, login, JWT signature verification,
  authenticated `/api/v1/auth/me`, and the unauthenticated 401 guard.
- Staging signing metadata is key ID `audiocode-staging-2026-12`, version
  `1`. This proves internal key-pair consistency, not compatibility with the
  Desktop trusted Root key. Do not use the Staging key as a Production trust root.
- After synthetic runtime tests and cleanup, all seven application-table
  counts (users, subscriptions, device seats, license leases, usage events,
  payment orders, and error reports) are zero.

## Frontend staging

- Config: `cloudflare/frontend/wrangler.staging.toml`
- Worker: `audiocode-frontend-staging`:
  `https://audiocode-frontend-staging.bijanbijane-1.workers.dev`.
- Active version: `967c1e59-b879-4a8f-a6ed-622babaa34e8` (100% traffic);
  deployment ID: `5104c063-fc5b-4089-b05e-c28742428dde`.
- Both `ASSETS` and `BACKEND` bindings are active. The Static Assets
  manifest contains the built Vite application and ONNX Runtime browser assets.
- Live root and `/?view=studio` return HTTP 200. A real Chromium smoke test
  verified the project title, transport deck, side dock, canvas, Persian RTL
  layout, and light theme, with no page errors, console errors, failed
  requests, or HTTP error responses.
- `/healthz`, public-key proxy, JS/CSS, manifest, and all four browser-facing
  WASM variants return HTTP 200. The unauthenticated account endpoint returns
  the expected HTTP 401 through the Frontend `BACKEND` Service Binding.
- HTML navigations, proxied API responses, and Worker-served WASM responses
  carry the configured COOP/COEP, frame, MIME-sniffing, and referrer headers.
  `run_worker_first` explicitly includes `/`, `/index.html`, and `/api/*`.
  The application shell passes through the Worker for security headers; all
  direct API calls are routed to the Backend Worker so unknown/local-only APIs
  return JSON 404 rather than the SPA shell. Other static files remain
  asset-first to avoid unnecessary Worker invocations.

## Build and deploy

From the repository root:

```sh
npm run build:cloudflare
npx wrangler deploy --config cloudflare/backend/wrangler.staging.toml
npx wrangler deploy --config cloudflare/frontend/wrangler.staging.toml
```

Deploy backend before frontend. Confirm the target Worker names and bindings
before every deploy. Do not use the default Production configs for staging.
Production deploys and Production D1 migrations require separate, operation-
specific owner approval.

## Verified live Staging state — 2026-12-01

This section supersedes earlier statements that the staging Workers were absent.
It does not change Production readiness or authorize Production deployment.

### Backend → D1

- `audiocode-backend-staging` is deployed; active version:
  `92645213-23a9-4a8e-be44-95dfe92fb274` (version 4, 100% allocation).
- Its `DB` binding points to the exact Staging D1 UUID above.
- Its four Rate Limiting bindings are present and use the Staging namespaces.
- D1 catalog readback confirmed the application tables and indexes. Both
  `0001_platform_core` and `0002_license_seat_index` are recorded as applied.
- Read-only D1 query returned `users.count = 0`; no test user was created.
- Backend Worker secret inventory returned no configured secrets. In particular,
  the original Ed25519 signing material is not provisioned in this Worker.
- GitHub Actions run
  [46651623706](https://github.com/bijanbijane/Audiocode/actions/runs/46651623706)
  successfully ran the pre-deployment smoke against the existing Worker:
  `GET /healthz` reported `status=ok,database=connected`, and unauthenticated
  `GET /api/v1/auth/me` returned HTTP 401. This is hosted-runner evidence for
  Backend → D1 and the unauthenticated guard, not a test of user registration.

### Frontend → Backend

- `audiocode-frontend-staging` exists at
  `https://audiocode-frontend-staging.bijanbijane-1.workers.dev`.
- Its active version is
  `ad0a5978-4b69-4c87-9da3-615ee8c4dec6` (version 1).
- Its `BACKEND` Service Binding points to `audiocode-backend-staging`.
  This is the correct server-to-server connection; it does not require an API
  token in browser code or a shared runtime token.
- **The active frontend version is only a bootstrap Worker, not the application.**
  Its settings have no `ASSETS` binding and no static assets are deployed.
  The bootstrap forwards `/healthz` and `/platform-api/*` to the backend, but
  returns HTTP 503 for ordinary application paths.
- The main-branch frontend source expects both `ASSETS` and `BACKEND`. Do not
  mark the frontend deployed until the real `dist-cloudflare/` assets and the
  matching Worker entrypoint are deployed and smoke-tested together.

### Deployment credential boundary

- The validated artifact from run 46651623706 was built on source SHA
  `02a0ba91c51a065c68d8afc08bd64175ed9d1839`, not the current main SHA. It
  contains 64 files and is retained as a historical build artifact; rebuild from
  the exact current main SHA before any deployment.
- Both Staging Wrangler dry-runs passed in that run: backend D1/rate-limit
  bindings and frontend static assets/Service Binding were resolved correctly.
- The workflow then failed closed because the GitHub Environment
  `staging` did not contain `CLOUDFLARE_API_TOKEN`; no Worker deployment
  occurred in that run.
- The user has explicitly directed that the deployment token must not be stored
  in GitHub. Therefore do not add that GitHub Environment secret or weaken the
  workflow's fail-closed preflight.
- A subsequent live Workers Builds API read (2026-12-03) found that a Build
  configuration and trigger have since been created for this Frontend Worker.
  The configuration is not safe to run: it selects the pre-existing
  `my-app build token` associated with another application, and its trigger
  targets this PR branch. Auto-build and previews are both disabled, and the
  build history is empty. Do not start a build or reuse that token.
- The remaining prerequisite is to replace the selected token with a dedicated
  user-owned token authorized only for the AudioCode Staging Worker, then
  validate the branch and deploy command before enabling or starting a build.
- The Cloudflare connector currently cannot create account API tokens because
  its OAuth authorization lacks the required API Tokens Write permission.
  No new token was created, exposed, or registered.
- The Cloudflare API token is a deployment credential only. Runtime connections
  are provided by the Frontend `BACKEND` Service Binding and Backend `DB`
  D1 Binding; neither should exchange or expose a Cloudflare API token.

### Remaining Staging acceptance gates

1. Establish a dedicated Cloudflare-managed build/deploy credential path that
   does not place the API token in GitHub and does not reuse another app's token.
2. Build the frontend from the exact current `main` SHA, deploy its static
   assets and Worker entrypoint, then verify browser assets and
   Frontend → Backend → D1 through a live request.
3. Recover the original AudioCode Ed25519 key pair, key ID and key version from
   the owner-controlled secure source, verify the pair against the existing
   trust root, and provision the values only as Backend Worker secrets. Do not
   generate replacement keys or change the Trust Root.
4. Re-run registration/login fail-closed and authenticated account smoke tests
   after the original signing material is provisioned.

Production Workers, Production D1, routes, custom domains, DNS and Production
secrets were not changed during this Staging work.


## Latest connector-level audit — 2026-12-01

This section supersedes any earlier statement that the Cloudflare connector has no Worker write access. It does not authorize Production changes.

### Live Worker configuration readback

- Backend active version: `92645213-23a9-4a8e-be44-95dfe92fb274`; active deployment: `72830084-25e6-4e95-89f7-6d5037886c3d`; 100% traffic. Settings readback confirms the Staging D1 binding `DB` and the four Staging rate-limit bindings. The Worker secret inventory is empty.
- Frontend active version: `ad0a5978-4b69-4c87-9da3-615ee8c4dec6`; Worker tag: `7172b83f33b34cc6b9505fb1bddfe8c7`; active deployment: `4f07c8ee-c216-4db0-8424-df8e63199d01`. Its settings contain only the `BACKEND` Service Binding. `has_assets=false`; no `ASSETS` binding or static asset bundle is present.
- Readback of the active Frontend script confirms it is a bootstrap module. It forwards `/healthz` and `/platform-api/*` to the backend, but returns HTTP 503 for ordinary application paths. Its proxy strips the `/platform-api` prefix, while the current main-branch source intentionally preserves that prefix. Do not treat the bootstrap as the AudioCode frontend.
- The current Frontend Worker has no Workers Builds trigger/configuration. A direct read of its trigger list returned an empty array.

### Credential and build-path audit

- The Cloudflare connector can write Worker scripts: a uniquely named, harmless permission-probe Worker was created and immediately deleted; the subsequent Worker inventory contains both AudioCode Staging Workers and unrelated EnglishCode/RadarTehran Workers; no permission-probe resource remains and those other applications were left unchanged.
- The connector cannot access user API-token endpoints: `GET /user/tokens/permission_groups` returned HTTP 403 (OAuth scope unavailable). The account-owned token list is empty.
- Cloudflare's current Workers Builds documentation states that the Builds API requires a user-owned API token; account-owned API tokens are not supported for this flow. The account has one existing build token named `my-app build token`, associated with another application. It is out of scope and must not be reused.
- No AudioCode Workers Builds trigger or build token was created. Do not reuse another application's token, put a Cloudflare token in GitHub, or put any token in the browser.
- GitHub Actions run [46651623706](https://github.com/bijanbijane/Audiocode/actions/runs/46651623706) built and validated an artifact from old SHA `02a0ba91c51a065c68d8afc08bd64175ed9d1839`, but stopped at the missing `CLOUDFLARE_API_TOKEN` preflight. The artifact is stale relative to current main `5dffe5bc9c03bbc79ff7d4529e9f3c556952c886`; it must not be deployed.
- Current main CI for `5dffe5bc9c03bbc79ff7d4529e9f3c556952c886` passed: Architecture run [46702046878](https://github.com/bijanbijane/Audiocode/actions/runs/46702046878) and AVAPARDAZ run [46702046956](https://github.com/bijanbijane/Audiocode/actions/runs/46702046956). These runs do not include a fresh Cloudflare asset build or deployment.
- Direct Worker-script writes through the connector are available, but the current execution interface does not provide a supported way to transfer the complete static asset directory into the Cloudflare Assets upload API. The only inspected historical artifact (SHA `02a0ba91`) contained about 33 MB of uncompressed frontend assets; the exact current-main asset size has not been measured. No partial or placeholder asset bundle was deployed.

### Trust-root and database boundaries

- The Backend Worker has no configured secrets. The original Ed25519 private/public pair, key ID, and key version were not found in the repository or searchable project Library. The Notion engineering checkpoint also records that the original trust root is an owner-controlled prerequisite. Do not generate, rotate, or substitute a key.
- Staging D1 records migrations `0001_platform_core` and `0002_license_seat_index`; Production D1 records only `0001_platform_core`. Production was queried read-only and was not migrated.
- The Staging Backend health and D1 `SELECT 1` smoke passed on the GitHub runner in run [46651623706](https://github.com/bijanbijane/Audiocode/actions/runs/46651623706). Unauthenticated `/api/v1/auth/me` returned 401; registration without the original signing material remains fail-closed with 503. No user rows were created.
- Frontend HTTP smoke and full browser → Frontend Worker → Backend → D1 integration remain NOT VERIFIED.

### Exact remaining prerequisites

1. Establish a user-owned Cloudflare API-token path for Workers Builds. Cloudflare's Builds API requires Account-level `Workers Builds Configuration: Edit` and `Workers Scripts: Read`. For deployment, scope `Workers Editor` only to the existing `audiocode-frontend-staging` and `audiocode-backend-staging` Workers; add User Details: Read and Memberships: Read only if the Builds flow requires them. The current ChatGPT Cloudflare OAuth connection cannot access user-token endpoints (403). Keep the token in Cloudflare-managed integration/build configuration only—never in chat, GitHub, or the browser. Do not use the existing `my-app build token`.
2. Build from the exact current `main` SHA and publish the complete `dist-cloudflare/` Static Assets bundle together with the matching Frontend Worker source.
3. Recover the original Ed25519 key pair, key ID, and version from the owner's secure source; verify it against the existing Desktop trust root before provisioning Worker Secrets.
4. Run live Frontend asset, service-binding, API routing, registration/login fail-closed, and authenticated account smoke tests. Do not create real customer data for testing.

**Disposition:** PARTIALLY COMPLETED — Backend → Staging D1 is verified. Frontend assets and trust-root-dependent authentication are blocked. Production remains untouched.


## Exact-main CI reconciliation — 2026-12-01

- At the time these CI runs were observed, `main` was at documentation-only HEAD `116838408113ec6ef7b77f9d945b7f84ab571fc3`; the application source tested by the runs remained at SHA `753c408c8b825c15bc37f583a625f9497891c65e`. Subsequent commits in this section update only this staging evidence document.
- AVAPARDAZ run [46706631807](https://github.com/bijanbijane/Audiocode/actions/runs/46706631807), on source SHA `753c408c8b825c15bc37f583a625f9497891c65e`: Level 1, Levels 2–4, and Level 5 all COMPLETED / SUCCESS. This includes the Cloudflare static-assets build, WASM size checks, frontend/backend Wrangler dry-runs (validation only), browser E2E, real ONNX/WASM inference, and CEP/supply-chain audit.
- Architecture Governance run [46706632013](https://github.com/bijanbijane/Audiocode/actions/runs/46706632013), on the same source SHA: core typecheck, reliability/fault-injection, quality gates, production build, Koochik provenance/license checks, and native runtime/binary verification jobs COMPLETED / SUCCESS. The cross-target internal installer package job subsequently COMPLETED / SUCCESS; all Architecture Governance jobs are now terminal and the workflow COMPLETED / SUCCESS.
- AVAPARDAZ run [46707043718](https://github.com/bijanbijane/Audiocode/actions/runs/46707043718), on documentation-only HEAD `116838408113ec6ef7b77f9d945b7f84ab571fc3`: Levels 1, 2–4, and 5 COMPLETED / SUCCESS.
- The CI runs validate source/build/test behavior only. They do not deploy the frontend assets, provision signing secrets, or verify live browser → Frontend Worker → Backend Worker → D1 traffic. The live Staging inventory above remains authoritative for deployment state.


## Live Staging re-audit — 2026-12-01 (latest connector readback)

- Frontend Worker `audiocode-frontend-staging` still has one binding only: Service Binding `BACKEND` → `audiocode-backend-staging`. The live settings response contains no `ASSETS` binding and no static-assets configuration.
- Frontend deployment inventory still contains exactly the bootstrap deployment `4f07c8ee-c216-4db0-8424-df8e63199d01`, with version `ad0a5978-4b69-4c87-9da3-615ee8c4dec6` receiving 100% traffic.
- Workers Builds readback for Frontend tag `7172b83f33b34cc6b9505fb1bddfe8c7` returned HTTP 404 / Cloudflare code `12040`: no build configuration is associated with this script tag. The Frontend build-trigger list returned an empty array.
- Backend secret-name inventory remains empty. Secret values were not requested or exposed.
- Current Frontend staging config in Git is `cloudflare/frontend/wrangler.staging.toml`: it declares `ASSETS` from `../../dist-cloudflare` and `BACKEND` to the staging backend. The live Worker does not yet match this intended config.
- The Cloudflare API supports a three-stage direct Static Assets upload (manifest/session, multipart file-byte upload, then attach assets to a Worker version). The connector can form multipart requests, but this session has no access to the complete built `dist-cloudflare/` file tree or a current-main asset artifact; external fetches from the Cloudflare execution sandbox are blocked. Do not submit a partial manifest or deploy placeholder assets. Preferred route remains Cloudflare Workers Builds from the official repository once its required user-owned credential path is available.
- No Worker, asset, secret, Build trigger, or Production resource was modified during this read-only re-audit.


## Continuation evidence — 2026-12-03

This section supersedes earlier assumptions where live Cloudflare state has since changed. All checks below are for the isolated Staging Workers and Staging D1 only.

### Authoritative source

- Current `main` HEAD observed during this continuation: `c312d0e7881937815284c2e119d9977ea45e0b72`.
- The earlier investigation SHA `7e726a51e1c51ebdc171c22e51856dda379246d5` is no longer the current `main` head.
- The current PR for the dependency fix and verified Staging status documentation is PR #15. It is not merged.

### Live Worker and D1 state

- `audiocode-backend-staging`: active Worker version 9, version ID `328fd62a-2ccd-4132-89e7-0c0b801c7ab0`.
- Backend version 9 was created by secret updates. The active Worker content is the full Backend API implementation, not the initial D1 bootstrap.
- The Backend source file `cloudflare/backend/src/index.ts` has not changed since the source commit recorded on Backend version 4 (`6e71642b0eeb0087101175d08af0e656b276d00f`); current `main` retains that implementation.
- Backend bindings include the Staging D1 database and four rate limiters. Five secret names are configured: `ED25519_PRIVATE_KEY_PEM`, `ED25519_PUBLIC_KEY_PEM`, `ED25519_KEY_ID`, `ED25519_KEY_VERSION`, and `ACCESS_TOKEN_TTL_SECONDS`. Secret values were not read or logged.
- Staging D1 has migrations `0001_platform_core` and `0002_license_seat_index` applied.
- After temporary authentication tests and cleanup, users, subscriptions, device seats, license leases, usage events, payment orders, and error reports all returned to zero rows.
- No KV or Durable Object binding is required by the current Cloudflare Worker source/configuration. R2 remains excluded.

### Backend and Service Binding runtime evidence

GitHub Actions run [46971352451](https://github.com/bijanbijane/Audiocode/actions/runs/46971352451) completed successfully against the deployed Staging URLs:

- Backend `/healthz`: HTTP success, `status=ok`, `database=connected`.
- Backend `/api/v1/crypto/public-key`: Ed25519 public key metadata returned successfully.
- Runtime signing-key guard derived the public key from the configured private key and timing-safely matched it against the configured public key.
- Staging signing metadata reported key ID `audiocode-staging-2026-12`, version `1`.
- Registration, login, JWT signature verification, and authenticated `/api/v1/auth/me` all passed using a temporary synthetic account. The account was deleted after the run; D1 was re-queried and returned to zero rows.
- Unauthenticated `/api/v1/auth/me` returned HTTP 401.
- Frontend `/healthz` reached Backend through the `BACKEND` Service Binding.
- Frontend `/platform-api/api/v1/crypto/public-key` reached the Backend public-key endpoint.
- Frontend `/platform-api/api/v1/auth/me` preserved the Backend HTTP 401 authentication guard.
- The temporary PR-only runtime smoke job was reverted after verification so future PR updates do not create synthetic users automatically. The existing Staging deployment workflow remains manual-only.

These checks establish that the configured Staging Ed25519 key pair is internally consistent and that Staging JWT issuance/verification works. They do **not** establish that this Staging public key matches the Desktop application's trusted Root key. The Staging key must not be treated as the Production trust root.

### Frontend asset deployment blocker

- `audiocode-frontend-staging`: active version 1, version ID `ad0a5978-4b69-4c87-9da3-615ee8c4dec6`.
- The active Worker has the `BACKEND` Service Binding but no `ASSETS` binding and reports `has_assets=false`.
- The deployed code is still the small bootstrap Worker: it proxies `/healthz` and `/platform-api/*`, and returns HTTP 503 for ordinary website paths.
- The actual repository entry point `cloudflare/frontend/src/index.ts` requires both `ASSETS` and `BACKEND`; `cloudflare/frontend/wrangler.staging.toml` defines the generated `dist-cloudflare` asset directory.
- Live HTTP check of `https://audiocode-frontend-staging.bijanbijane-1.workers.dev/` returned HTTP 503. JavaScript, CSS, SPA navigation, and browser bootstrap therefore remain unavailable.

### Exact deployment authorization findings

- `GET /user/tokens/permission_groups` returned Cloudflare HTTP 403, error 9109. The OAuth connection cannot access user-token management endpoints; Cloudflare requires a user API token with API Tokens Read or API Tokens Write for that endpoint. This 403 is **not** evidence that API Tokens Write is inherently required for Worker deployment.
- A later live Workers Builds API read on 2026-12-03 supersedes the earlier 404: a
  configuration now exists for script tag `7172b83f33b34cc6b9505fb1bddfe8c7`.
  It points to `bijanbijane/Audiocode`, branch
  `fix/ws-miniflare-current-main-2026-12-03`, with the expected Staging
  build/deploy commands. However, its selected build token is
  `my-app build token`, which belongs to another application and must not be
  used for AudioCode. Auto-build and previews are disabled; no builds are
  recorded. The trigger's branch include is the PR branch, not `main`.
- Cloudflare's Worker Assets Upload Session API accepts Workers Scripts Write; the current permission model expresses deployment access as Editor scoped to the individual existing Worker. See [Cloudflare Workers roles and permissions](https://developers.cloudflare.com/workers/authorization/workers/) and [Create Worker Assets Upload Session](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/assets/subresources/upload/methods/create/).
- The Cloudflare Workers Builds API requires a **user-owned API token** with Account-level `Workers Builds Configuration: Edit` and `Workers Scripts: Read`. Cloudflare explicitly distinguishes this API token from the separate build-token UUID used by the build system. The deployment build token must have `Editor` access scoped only to the existing `audiocode-frontend-staging` Worker. The current Workers role model supports per-Worker Editor; the legacy direct-upload permission is `Workers Scripts Write`.
- Do not accept Cloudflare's automatically generated broad Build token unchanged: its default permissions include account-wide Workers Scripts, KV, R2, and zone Workers Routes access. Use a custom least-privilege token; no R2, KV, zone-route, or Production access is needed for this task.
- Proposed Workers Builds configuration: repository `bijanbijane/Audiocode`, branch `main`, root directory `/`, build command `bun install --frozen-lockfile && npm run lint && npm run build:cloudflare`, deploy command `npx --yes wrangler@4.169.0 deploy --config cloudflare/frontend/wrangler.staging.toml`, and `previews_enabled=false`. This deploy command targets the Staging Worker name declared in the Staging Wrangler config.
- The current Cloudflare connector is OAuth and cannot create/read user API tokens.
  No dedicated token was created or exposed in this session, and no build was
  started. The existing unrelated token remains selected in the configuration;
  it must be replaced before any build can be run. No token is stored in GitHub.
- GitHub Actions can build the Worker bundle, but the `actions/upload-artifact@v4` step fails with `Artifact storage quota has been hit`. In run 46971352339 the Backend bundle itself built successfully (28.0 KB); only artifact publication failed. Other release jobs have the same account-level quota failure. Existing artifacts were not deleted.

### Current disposition

- Backend Worker, Staging D1, Frontend-to-Backend Service Binding, Ed25519 key-pair self-consistency, registration/login/JWT verification, and API authorization: runtime verified.
- Frontend static asset deployment and browser application: blocked by the absence of a dedicated authorized Workers Builds deployment path / Workers Scripts Write access and the lack of a transferable current build artifact.
- Production Workers, DNS, secrets, and databases remain unchanged.

## Latest Staging deployment and runtime verification — 2026-12-03

- The frontend was built from local candidate merge commit
  `7e9dfe8fd11f132ec06f5af9c62572aa61b519b2`, which combined PR head
  `510c63b83046ba1fef403501036d0988761ab8bc` with then-current
  `origin/main` `68ee706cf847ee154c7164fb791562cac161f455`.
- Deployment was performed manually using the authorized local Wrangler
  OAuth session. The merge candidate was not pushed to the PR branch at the
  time of this note.
- Targeted routing corrections added `/` and `/index.html` to
  `assets.run_worker_first`, ensuring HTML responses receive the security
  headers implemented by `cloudflare/frontend/src/index.ts`, and `/api/*` so
  API requests never fall through to the SPA HTML response. This avoids
  routing every JS/CSS/image request through the Worker.
- After the correction, root returned HTTP 200 with
  `Cross-Origin-Opener-Policy: same-origin`,
  `Cross-Origin-Embedder-Policy: credentialless`,
  `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and
  `Referrer-Policy: strict-origin-when-cross-origin`.
- Chromium verified `crossOriginIsolated === true` and
  `SharedArrayBuffer` availability in the Studio route. Page errors, console
  errors, failed network requests, and HTTP error responses were all zero.
- Typecheck, Cloudflare asset build, Wrangler Staging dry-run, and 21 backend
  contract tests passed on the candidate. The Vite build emitted existing
  non-fatal warnings for a `__dirname` config usage and a large JS chunk.
- Workers Builds remains disconnected from a safe credential: its selected
  token is the unrelated `my-app build token`. The current OAuth connection
  receives HTTP 403 for `GET /user/tokens` because it lacks API Tokens
  Read/Write. No unrelated token was reused and no token secret was created
  or exposed. Manual Wrangler deployment remains the verified Staging path.
- Direct `/api/v1/crypto/public-key` now returns HTTP 200 from the Backend
  Worker; unauthenticated `/api/v1/auth/me` returns the expected 401; local-only
  `/api/shahab/runtime-status` returns JSON 404 instead of SPA HTML. Background
  SHAHAB probes no longer overwrite active Studio action notices; the
  transcript status remains explicitly “Local ASR Not Installed” when the
  local companion is absent.
- No D1 writes, Production changes, DNS changes, or secret changes were made
  during this deployment.
