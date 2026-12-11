# AudioCode Cloudflare Frontend Worker

## Current Staging state — 2026-12-03

- Worker: `audiocode-frontend-staging`
- URL: `https://audiocode-frontend-staging.bijanbijane-1.workers.dev`
- Active version: `967c1e59-b879-4a8f-a6ed-622babaa34e8` (100% traffic).
- Deployment ID: `5104c063-fc5b-4089-b05e-c28742428dde`.
- Both `ASSETS` and `BACKEND` bindings are active; the real Vite application
  and ONNX Runtime browser assets are deployed.
- Root and Studio routes return HTTP 200. Chromium smoke verification confirms
  the Studio mounts its project title, transport deck, side dock, and canvas
  with Persian RTL and light theme; no page/console errors or failed requests.
- Direct `/api/v1/crypto/public-key` returns HTTP 200 through the Backend
  binding; unauthenticated `/api/v1/auth/me` returns the expected HTTP 401.
  Local-only `/api/shahab/runtime-status` returns a JSON 404 instead of the
  SPA shell. `/platform-api/*` remains routed through the same Service Binding.
- The repository Worker source in `src/index.ts` requires both `ASSETS` and
  `BACKEND`. `wrangler.staging.toml` binds `ASSETS` to
  `../../dist-cloudflare` and `BACKEND` to
  `audiocode-backend-staging`.

Production Workers, domains, DNS, and routes have not been changed.

## Responsibilities and data boundary

- Serve the Vite application shell and static runtime assets from
  `dist-cloudflare/` using Workers Static Assets.
- Route same-origin `/platform-api/*` and direct `/api/*` requests through the
  `BACKEND` Service Binding, preserving each public path. Unknown/local-only
  API routes must return backend JSON 404 responses, never the SPA HTML shell.
- Apply the source-level COOP/COEP, content-type, frame, and referrer headers.
  Live checks confirm these headers on the HTML shell, proxied API responses,
  and Worker-served WASM. The root and `/index.html` paths run Worker-first;
  `/api/*` is also Worker-first and routed to the backend. Other static assets
  remain asset-first to avoid an invocation on every file.
- Keep audio processing, project files, transcripts, and model weights local
  to the browser/desktop runtime. No user content or model weights belong in
  Cloudflare storage. R2 is out of scope.

## Build and deploy configuration

The isolated Staging build is validated from the repository root with:

```sh
bun install --frozen-lockfile
npm run lint
npm run build:cloudflare
npx --yes wrangler@4.169.0 deploy --dry-run --config cloudflare/frontend/wrangler.staging.toml
```

The Cloudflare-specific build emits `dist-cloudflare/`, including self-hosted
ONNX Runtime JavaScript and gzip-compressed `.wasm.gz` assets. The Worker
fetches `*.wasm.gz` with `Accept-Encoding: identity`, gunzips once, validates
WASM magic (`00 61 73 6d`) plus release digests when available, and returns
raw `application/wasm` **without** `Content-Encoding`. Model weights are
excluded from the build output. The AVAPARDAZ CI dry-run is configured to use
the explicit Staging Wrangler config; it does not deploy.

## Required deployment path — Cloudflare Workers Builds

A Workers Builds configuration and trigger exist for this Worker, but the
selected token is the unrelated `my-app build token` and must not be reused.
The trigger targets the PR branch; auto-build and previews are disabled and
the build history is empty.

Cloudflare's documented REST API examples use a **user-owned** API token
with Account-level `Workers Builds Configuration: Edit` and
`Workers Scripts: Read` to manage Build configurations. The current ChatGPT
Cloudflare connection already has Workers Builds write access: a validation-only
POST with an empty body returned the expected `400 Invalid request body`, not
an authorization error. The connector also verified repository access. Do not
grant API Tokens Write to the ChatGPT connection.

The remaining requirement is a dedicated **user-owned Build API token** for
the build system. Create it under My Profile > API Tokens with the
`Individual Workers: Editor` role scoped only to the existing
`audiocode-frontend-staging` Worker. This grants deploy/update access to that
Worker only; it does not grant access to other Workers or allow creating or
deleting Workers. Select that token in the Worker's Settings > Builds > API
token section to create a dedicated Build Token UUID. Do not accept the broad
default token permissions (R2, KV, all-zone Routes, account-wide Worker edit),
and do not reuse the unrelated `my-app build token`.

The Cloudflare GitHub App can already read repository
`bijanbijane/Audiocode` (repository ID `1460497848`); the read-only
configuration-autofill endpoint succeeded for `main`. No additional GitHub
App authorization is currently required.

Once a dedicated user-owned API token exists and is selected in the Worker
Build settings, its Build Token UUID can be read through the current Cloudflare
connection and the existing configuration can be updated. No token secret
needs to be shared in chat or stored in GitHub. The current OAuth connection
cannot create or list user API tokens: `GET /user/tokens` returns HTTP 403
because API Tokens Read/Write is not authorized.

Use these settings when connecting the Worker:

| Setting | Value |
|---|---|
| Repository | `bijanbijane/Audiocode` |
| GitHub account ID | `338238765` |
| Repository ID | `1460497848` |
| Worker tag | `7172b83f33b34cc6b9505fb1bddfe8c7` |
| Branch | `main` |
| Root directory | `/` |
| Build command | `bun install --frozen-lockfile && npm run lint && npm run build:cloudflare` |
| Deploy command | `npx --yes wrangler@4.169.0 deploy --config cloudflare/frontend/wrangler.staging.toml` |
| Previews | Disabled |

The deploy command targets the Worker name in the Staging Wrangler config; it
does not target Production. Keep the credential in Cloudflare-managed
configuration. Never put token values in chat, source files, GitHub repository
secrets, browser code, workflow output, or reports.

The repository's manual `audiocode-staging-deploy.yml` workflow remains
manual-only and fail-closed. It expects `CLOUDFLARE_API_TOKEN` in the GitHub
Staging Environment, which is intentionally not populated because the
authorized deployment path must not store the Cloudflare token in GitHub.
Do not use this workflow to deploy until its credential boundary is explicitly
reworked; Cloudflare Workers Builds is the intended path.

## Browser account and session flow

The Studio mounts `PlatformAccountMenu` from `src/App.tsx`. It uses the
same-origin `/platform-api/api/v1/*` contract for registration, login, and
authenticated `GET /api/v1/auth/me`. In the Workers topology, the Frontend
routes these requests through the `BACKEND` Service Binding; browser code
does not need the Backend Worker hostname. Same-origin routing does not need
a cross-origin CORS exception.

The access token is stored in tab-scoped `sessionStorage`, checked against
its JWT expiry, and cleared on 401/expiry. Sign-out is client-side only; the
stateless JWT can remain valid until expiry (default one hour). This is not
server-side token revocation. The live Studio startup and browser rendering
were verified; registration/login and authenticated account flows still need
their separate signing-key and synthetic-account acceptance tests.

## Related backend capability limits

The Cloudflare Backend Worker currently implements health, public-key
discovery, registration/login, offline-license lease issuance, usage events,
and sanitized error reporting. Model catalog/manifest delivery, subscription
purchase, payment checkout/webhooks, and provider-specific payment integration
are not implemented in this Worker. See `../backend/README.md` and
`../STAGING.md` for current Staging evidence and remaining gates.

## Security and validation

The Node tests cover service-binding proxy preservation, static asset fallback,
health isolation, and backend-unavailable behavior. CI builds
`dist-cloudflare/` and performs Wrangler dry-runs against the explicit Staging
configs. These checks do not replace live browser validation.

Live Staging smoke verification has already confirmed the application shell,
Studio startup, and browser isolation. Remaining browser/runtime acceptance
work should verify from the public URL that:

1. `/` returns the actual SPA HTML, not the bootstrap response.
2. All referenced JavaScript, CSS, workers, and compressed WASM assets load
   without 4xx/5xx or browser console errors.
3. SPA deep links return the application shell.
4. `/platform-api/*` routes through the Service Binding and preserves backend
   auth/error status codes.
5. Security headers are present on HTML, Worker-served WASM, and proxied API
   responses. Other static assets are currently served asset-first.
6. Registration/login/session/account flows work in a real browser and D1
   contains only explicitly created synthetic test rows, removed after testing.

No Production route, DNS record, Worker, secret, or database is part of this
Staging task.
