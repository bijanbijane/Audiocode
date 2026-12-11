# Staging model-catalog signing key

STAGING ONLY. Do not reuse for production.

- Private key signs `cloudflare/backend/model-catalog/v1/manifest.json`
- Public key is pinned in `src/lifecycle/modelCatalogPublicKeys.ts`
- Signature covers exact raw UTF-8 bytes of manifest.json (Ed25519 detached)
