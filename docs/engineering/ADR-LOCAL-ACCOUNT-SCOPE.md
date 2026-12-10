# ADR — Local Account Namespace / Browser Profile Scope (AC-09-001 Path A)

**Status:** Accepted  
**Date:** 2026-12-10  
**Decision:** Path A — Browser Origin/Profile scope is sufficient for local project content.

## Context

IndexedDB (`avapardaz_project_hub_v1`) and OPFS are Origin-scoped. Product does **not** require a separate local SQL database with independent username/password for content.

## Decision

1. Local content ownership = Browser Origin + Profile (+ optional `ownerAccountId` when Platform session is logged in).
2. There is **no** independent local DB username/password for project content.
3. When a Platform account is authenticated, new/updated project records MUST stamp `ownerAccountId`.
4. Opening or exporting a project owned by a different `ownerAccountId` requires an explicit switch/warning (lock/export warnings).
5. Passwords for Platform accounts remain on Cloudflare D1 auth only — never stored as local content encryption keys in LocalStorage plaintext.

## Consequences

- Two Platform accounts on the same browser profile cannot silently claim each other’s projects as owner without an explicit account switch.
- Cross-device content sync is out of scope (local-first).
- Path B (credentialed encrypted store) is deferred unless product revisits this ADR.
