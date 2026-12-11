# Platform API browser authentication

The Studio entry point mounts `PlatformAuthShell`, which uses the existing
same-origin `PlatformApiClient` contract for registration and login.

## Session behavior

- Registration: `POST /platform-api/api/v1/auth/register`.
- Login: `POST /platform-api/api/v1/auth/login`.
- Logout: `POST /platform-api/api/v1/auth/logout` (durable D1 `revoked_jtis`; Fail-Closed if revoke write fails). Client clears local store after the server call and surfaces `SERVER_LOGOUT_FAILED` when revoke fails.
- Both endpoints return the API-issued `{ userId, accessToken }` session.
- The opaque access token is stored in `sessionStorage`, scoped to the browser tab.
  It is never placed in localStorage, a URL, logs, or telemetry.
- Initialization restores a structurally valid tab session. The current API has
  no session-introspection endpoint, so restoration is provisional; the first
  protected API request is the server-side validity check.
- Logout removes the browser's token. The current backend has no individual
  token-revocation/logout endpoint, so this is client-side logout only. A copied
  token remains valid until expiry or account deactivation.
- There is no refresh-token endpoint. The UI does not decode JWTs or invent an
  expiry policy; expired tokens are rejected by protected API routes.

## Backend activation gate

The Cloudflare Worker requires the existing Ed25519 key pair, key ID and key
version to issue JWTs for both registration and login. These are the same
trust-root materials used by license signing. No replacement key may be
generated. Until the original key material is recovered and verified, live
registration/login is expected to fail closed with
`PLATFORM_SIGNING_NOT_CONFIGURED`. This does not block UI and session-manager
unit tests against a mocked API.

The Cloudflare Worker also requires its configured D1 and AUTH_RATE_LIMITER
bindings. The production D1 must not be used by a development deployment.

## Regression validation

Run `npm run test:separation` to execute the Platform API client, session lifecycle,
compatibility proxy, loopback routing and backend service contract tests. The
session lifecycle suite covers registration, login, initialization, malformed
storage, logout, API errors and storage failure behavior.
