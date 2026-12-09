# AudioCode Cloudflare / GitHub secrets checklist

Never commit secret values. Never put signing keys or API tokens in Vite
`VITE_*` variables or browser bundles. R2 is not used.

## GitHub Actions — Environment `staging`

Required for `.github/workflows/audiocode-staging-deploy.yml`:

| Name | Where | Purpose |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | GitHub → Settings → Environments → **staging** → Secrets | Wrangler deploy + remote D1 migrations for Staging Workers only |
| `CLOUDFLARE_ACCOUNT_ID` | Optional Environment secret (defaults to `5bafb2033937006704e81afcc0b18b38` / account Bijanbijane) | Selects Cloudflare account; set explicitly if you prefer not to rely on the workflow default |

Token scope (least privilege): edit only `audiocode-backend-staging` and
`audiocode-frontend-staging`, plus D1 edit for `audiocode-staging-db`. Do **not**
grant R2, KV, zone Routes, or Production Worker/D1 access for this workflow.

## Wrangler / Worker secrets — `audiocode-backend-staging`

Provision with `wrangler secret put <NAME> --config cloudflare/backend/wrangler.staging.toml`
(or the Cloudflare dashboard). Live Staging already expects these names:

| Name | Required |
|---|---|
| `ED25519_PRIVATE_KEY_PEM` | Yes (Staging signing private key PEM) |
| `ED25519_PUBLIC_KEY_PEM` | Yes (matching public key PEM) |
| `ED25519_KEY_ID` | Yes |
| `ED25519_KEY_VERSION` | Yes |
| `ACCESS_TOKEN_TTL_SECONDS` | Present on live Staging as a secret; optional semantically (Worker defaults to `3600`) |

Do not generate a Production trust-root key as a Staging substitute.

## Frontend API base URL / CORS

- Browser client uses same-origin `/platform-api` only (`PlatformApiClient`).
- Frontend Worker `BACKEND` Service Binding proxies `/platform-api/*` and `/api/*`
  to `audiocode-backend-staging`. No cross-origin CORS headers are required.
- Do not point the browser at `https://audiocode-backend-staging.bijanbijane-1.workers.dev`
  directly.

## D1 bindings (repo mirrors live account)

| Env | database_name | database_id | Worker |
|---|---|---|---|
| Staging | `audiocode-staging-db` | `bdfee758-d69a-4242-99bf-c27b283396b6` | `audiocode-backend-staging` |
| Production (config only; Worker not deployed) | `audiocode-db` | `44565b91-1f85-4e6c-8e58-227dc82ced47` | `audiocode-backend` |

User identity and subscription rows share that single D1 database per environment.
Do not delete either database. Do not touch non-AudioCode resources.
