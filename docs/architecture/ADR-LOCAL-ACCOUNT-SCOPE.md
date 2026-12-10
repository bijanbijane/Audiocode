# ADR: Local Account Scope (AC-10-006 Path A)

## Status

Accepted — Browser Profile / Origin Scope

## Context

AudioCode Local Studio stores projects in IndexedDB, which is scoped to the browser origin/profile, not to an application-level username/password vault. Implementing credentialed per-user encrypted local stores (Path B) would require KDF + OS keychain integration and a migration program outside the current consumer Local-first model.

## Decision

**Path A — Browser Profile Scope**

1. IndexedDB remains origin/profile scoped.
2. When a user is logged in, project records MUST carry `ownerAccountId` equal to the authenticated account id.
3. List/open/mutate filters enforce that namespace for logged-in sessions.
4. Product UI and docs MUST NOT promise an independent password-isolated local database.
5. Logout leaves data on the same browser profile; access messaging must state this clearly.

## Consequences

- Shared browser profiles can still see the same IndexedDB data; this is an explicit product boundary, not a crypto guarantee.
- Multi-account separation on one profile is logical (`ownerAccountId`) only.
- Path B (argon2id/scrypt encrypted vault) remains a future option and is out of scope for this remediation.
