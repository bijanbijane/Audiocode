# AudioCode Cloudflare staging

The staging environment is isolated from Production and uses explicit config files.
Never deploy the default configs for staging: `cloudflare/backend/wrangler.toml`
binds the Production D1 database and `cloudflare/frontend/wrangler.toml`
binds the Production backend Worker.

## Backend staging

- Config: `cloudflare/backend/wrangler.staging.toml`
- Worker: `audiocode-backend-staging`
- D1: `audiocode-staging-db` (`bdfee758-d69a-4242-99bf-c27b283396b6`)
- D1 migrations directory: `cloudflare/migrations`
- Four rate-limit namespaces are isolated from the Production config.
- Original Ed25519 signing secrets are intentionally not provisioned in staging.
  Registration, login, public-key and protected authentication paths therefore
  fail closed until the original trust material is recovered and verified.

## Frontend staging

- Config: `cloudflare/frontend/wrangler.staging.toml`
- Worker + Workers Static Assets, not Pages. The existing entrypoint uses the
  `ASSETS` binding for the SPA and compressed WASM, and a `BACKEND` Service
  Binding for `/platform-api/*`.
- The staging Service Binding targets only `audiocode-backend-staging`.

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
  workflow's fail-closed preflight. A separate Cloudflare-managed build/deploy
  path must be authorized and configured before the real frontend bundle can
  be published.
- The account currently has one pre-existing Cloudflare Workers Build token
  named `my-app build token`, associated with other applications. It is
  explicitly out of scope and must not be reused for AudioCode.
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
