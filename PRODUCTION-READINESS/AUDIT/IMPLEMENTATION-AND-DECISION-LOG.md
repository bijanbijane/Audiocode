# Implementation and Decision Log

## 2026-12-11 — Full closure mandate

### D-01 Destination branch
**Decision:** Integrate remediations to `main` via GitHub PR after CI; no force-push.  
**Why:** Mandate §14 destination is `main`; Staging deploy workflow triggers on `push` to `main`.

### D-02 Production deploy
**Decision:** Prepare release pack only; do not deploy Production without Level-3 approval.  
**Why:** Mandate §12 Level 3.

### D-03 Package manager (AUDIT-009)
**Decision:** Bun is official developer install (`bun.lock`); retain `package-lock.json` for npm-invoked scripts; CI asserts README does not claim lockfile absence.  
**Alternatives rejected:** Deleting package-lock would break npm script paths; Bun-only CI rewrite is out of batch scope.

### D-04 AUDIT-011 scope
**Decision:** Extract workflow-stage + project-open helpers first; do not rewrite ASR/Import engines.  
**Why:** Equal-behavior vertical slice; regression risk of full App rewrite.

### D-05 AUDIT-012
**Decision:** Treat Cloudflare D1 list `num_tables` as non-authoritative; schema_master query is evidence source; no schema mutation.  
**Why:** Root cause is metadata reporting, not missing tables.

### D-06 Staging vs tip
**Decision:** Redeploy Staging by merging to `main` (workflow) and/or wrangler if credentials allow; refresh STAGING.md with SHA + smokes.  
