# AudioCode Cloudflare Backend Worker

Status: source foundation implemented; not deployed and not connected to production traffic.

## Implemented in this increment

- Native Worker fetch entrypoint; no Fastify listener or PostgreSQL driver.
- D1-backed registration and login using the existing users table.
- Legacy password compatibility: 16-byte random salt, scrypt N=16384/r=8/p=1, 64-byte derived key, stored as saltHex:keyHex.
- Legacy EdDSA JWT header and claims: alg=EdDSA, typ=JWT, sub, email, iat, exp.
- Public-key discovery validates the configured Ed25519 private/public key pair before returning SPKI, key ID and version.
- Accepts direct API paths and the existing /platform-api prefix.
- Auth endpoints fail closed unless a Cloudflare Rate Limiting binding is configured.
- Health endpoint exposes no secrets or account data.

## Required bindings and secrets before publication

D1 binding DB points to audiocode-db (existing Production database ID: 44565b91-1f85-4e6c-8e58-227dc82ced47).

Provision and attach a Cloudflare Rate Limiting binding named AUTH_RATE_LIMITER. The Worker keys limits by route and Cloudflare-provided client IP. Without it, register/login return 503.

Provision these values only through Worker Secrets/Vars:
- ED25519_PRIVATE_KEY_PEM — existing production private key.
- ED25519_PUBLIC_KEY_PEM — matching existing public key.
- ED25519_KEY_ID — existing key identifier.
- ED25519_KEY_VERSION — existing key version; default is 1 but must be confirmed against desktop trust root.
- ACCESS_TOKEN_TTL_SECONDS — optional; defaults to 3600.

Do not generate, rotate or substitute the production signing key. If the existing key material and identifier cannot be recovered and matched, the Worker must not issue JWTs or license envelopes.

## Deliberate limitations

Implemented routes: GET /healthz, GET /api/v1/crypto/public-key, POST /api/v1/auth/register, POST /api/v1/auth/login.

Not implemented: JWT middleware on protected routes, D1 license lease issuance and seat enforcement, license sync/revocation, model catalog/manifests, payment routes, usage telemetry, and sanitized error reporting. Unknown routes return 404; nothing is proxied to the legacy API.

The D1 schema does not yet fully represent the PostgreSQL license policy (including offline_grace_hours and legacy lease revocation/expiry fields). A separate additive migration and transactional concurrency design are required before license routes can be ported. No Production migration is included.

Tests use a structural D1 fake and Node crypto. They are not a substitute for Miniflare/workerd and D1 emulator integration tests. Cloudflare documents native support for node:crypto in Workers: https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/. Worker CPU limits and scrypt latency must be validated on the actual account before public authentication is enabled.
