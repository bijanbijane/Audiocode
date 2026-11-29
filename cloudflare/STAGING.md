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
