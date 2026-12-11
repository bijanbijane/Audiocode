# UDBR model catalog (Staging)

## Endpoints (Backend Worker, same-origin via Frontend `/api` proxy)

- `GET /api/v1/model-catalog/manifest.json`
- `GET /api/v1/model-catalog/manifest.sig`
- `GET /api/v1/model-artifacts/{modelId}/{version}/{fileName}` (Range required for `model.int8.onnx`)

## Signing

- Algorithm: Ed25519 over **exact** UTF-8 bytes of `cloudflare/backend/model-catalog/v1/manifest.json`
- Public key pinned in `src/lifecycle/modelCatalogPublicKeys.ts`
- Staging signing private key: `scripts/model-catalog/staging-signing-key.pem` (gitignored)

## Upstream artifacts

Immutable release: `model-catalog-rizeh-int8-v1.0.0` on the Audiocode GitHub repo. Worker streams Range responses; it never buffers the full ONNX file.

## Feature flag

`VITE_BROWSER_MODEL_DELIVERY_V2` defaults to **on**. Set to `false`/`legacy` to force Express `/prepare` (local development only).
