# AudioCode Cloudflare Frontend Worker

Status: source and Wrangler configuration prepared. `audiocode-frontend-staging` exists as a bootstrap Worker with the Backend Service Binding, but Static Assets are not deployed and ordinary website paths return HTTP 503.

## Responsibilities

- Serve the existing Vite production build from the repository root `dist/` using Cloudflare Workers Static Assets.
- Use SPA fallback for client-side routes.
- Route same-origin `/platform-api/*` requests through the `BACKEND` service binding to `audiocode-backend`, preserving the public prefix. The backend Worker normalizes it.
- Keep all audio processing, project files, model files and transcripts in the local browser/desktop runtime. This Worker only serves static application assets and forwards platform API requests.

## Build and deployment prerequisites

1. Build the Cloudflare-specific web bundle from the repository root with `npm run build:cloudflare`; Vite emits `dist-cloudflare/`, including the release manifest, self-hosted ONNX Runtime `.mjs` files, and gzip-compressed `.wasm.gz` runtime files. The ordinary `npm run build` remains unchanged and emits the uncompressed `dist/` output for non-Cloudflare targets.
2. Create/deploy `audiocode-backend` first and provision its required D1, Rate Limiting and existing Ed25519 bindings/secrets.
3. Deploy this Worker with the `BACKEND` service binding resolving to `audiocode-backend`.
4. Configure the production custom domain/route only after explicit deployment approval.

Wrangler resolves `assets.directory = "../../dist-cloudflare"` relative to this file. The Vite production build gzip-compresses every ONNX Runtime `.wasm` file to `.wasm.gz`; the Worker maps both `/ort/*.wasm` and Vite-hashed `/assets/ort-wasm-*.wasm` URLs to their compressed assets and returns `Content-Encoding: gzip`. This keeps each uploaded static asset below Cloudflare's 25 MiB per-file limit without changing the browser-facing WASM URL. The Vite production build now fails if known model-weight formats (ONNX, GGUF, GGML, safetensors, PyTorch, TFLite, CoreML, or model binaries under model/weights directories) appear in `dist/`. ONNX Runtime WASM/MJS runtime code is application code, not a model. No user uploads, audio, transcripts, projects, model weights, or application data are written to Cloudflare storage.

## Security headers

The Worker adds COOP `same-origin`, COEP `credentialless`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and a strict referrer policy. COOP/COEP preserve the cross-origin-isolation requirements used by the local WebAssembly/worker runtime.

## Validation

The Node test suite covers service-binding proxy preservation, static asset fallback, health isolation and backend-unavailable behavior. It does not replace a Wrangler dry-run or a production browser smoke test. No Worker has been published.

## Staging status — 2026-11-29

Wrangler configuration now defines `audiocode-frontend-staging` and binds its `BACKEND` service to `audiocode-backend-staging`. The Cloudflare static asset build completed successfully in GitHub Actions, but the staging frontend has not been deployed. The deployment workflow reached the backend deploy step and stopped because the GitHub Actions `CLOUDFLARE_API_TOKEN` secret is empty. No live frontend-to-backend request has been verified.

## Browser account/API flow

The Studio now mounts `PlatformAccountMenu` from `src/App.tsx`. It uses the existing same-origin `/platform-api/api/v1/*` client contract for registration, login, and authenticated `GET /api/v1/auth/me`. In the Cloudflare Workers topology, the frontend Worker routes `/platform-api/*` through its `BACKEND` Service Binding; this is server-to-server and does not expose the backend Worker hostname to browser JavaScript. The Vite separate-mode proxy targets the Fastify Platform API at `127.0.0.1:4000` for local development. Because both browser paths are same-origin, no cross-origin browser CORS exception is required.

The access token is stored in tab-scoped `sessionStorage`, checked against its JWT expiry, and cleared on 401/expiry. Sign-out is currently client-side only; the stateless JWT can remain valid until expiry (default one hour). This is not server-side token revocation.

### Backend staging dependency status

The target backend Worker is now deployed and its live D1 health/auth fail-closed smoke passed (GitHub Actions run `46293546534`, attempt 2). The frontend Worker itself remains undeployed: the staging workflow's frontend deploy step explicitly skipped because `CLOUDFLARE_API_TOKEN` is empty. The frontend Wrangler dry-run confirmed the 65-file static asset bundle and `BACKEND` Service Binding target, but there is no live frontend Worker URL or browser-to-backend request yet.


## Staging deployment workflow hardening — 2026-12-01

The staging workflow now uses the explicit `cloudflare/frontend/wrangler.staging.toml` file for frontend dry-run and deployment. It packages the validated `dist-cloudflare/` assets and compiled staging backend bundle into the `audiocode-staging-deploy-bundle` GitHub Actions artifact (7-day retention) before the deployment-credential preflight.

The workflow fails closed if the GitHub Actions `staging` Environment does not provide `CLOUDFLARE_API_TOKEN`. It no longer exits successfully after silently skipping backend or frontend deployment. A missing credential produces a failed deployment job while retaining the validated artifact; no Worker deployment is attempted.

For least-privilege GitHub Actions deployment, the intended token is an account-owned Cloudflare API token with the `Individual Workers Editor` permission (Workers `Editor` at Individual Workers scope) limited to `audiocode-backend-staging` and `audiocode-frontend-staging`. Cloudflare does not allow an individual-Worker role to create a Worker that does not exist yet; initial creation requires product-level Workers `Admin`. Therefore, create the empty `audiocode-frontend-staging` Worker once in the Cloudflare dashboard (without adding a custom domain or route), then create the narrowly scoped token and save it only as the GitHub Actions Environment secret `CLOUDFLARE_API_TOKEN` under `staging`.

This workflow uses Wrangler directly from GitHub Actions; it does not use Cloudflare Workers Builds or the shared `my-app build token`. Never reuse that shared token or expose any token value in source, logs, or chat. This branch does not create the Worker, create a token, change GitHub secrets, or deploy anything.

The pre-deploy and post-deploy smoke checks are read-only: they verify `GET /healthz` reaches the staging D1 and `GET /api/v1/auth/me` rejects a missing bearer with HTTP 401. They do not submit a valid registration payload or create a probe user, including after signing material is provisioned.


## Live Staging verification — 2026-12-03

The existing Frontend bootstrap Worker has a working `BACKEND` Service Binding: `/healthz`, `/platform-api/api/v1/crypto/public-key`, and the proxied unauthenticated `/auth/me` guard have all passed live runtime checks. The root website request still returns HTTP 503 because the active Worker has no `ASSETS` binding and no uploaded Static Assets. The source Worker in this directory requires both `ASSETS` and `BACKEND`; the Wrangler configuration points to the generated `dist-cloudflare/` directory. No Production route or domain is configured. See `../STAGING.md` for the exact deployment permission blocker.
