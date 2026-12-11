# Remaining Risks and Blockers

**Updated:** 2026-12-11T18:52Z (post-closure follow-through)

## Residual blockers

1. **Production deploy** — Level-3 operation-specific approval required. Production Workers/D1 untouched. Pack: `FINAL-PRODUCTION-READINESS-REPORT.md` + `PRODUCTION-ROLLBACK-AND-SMOKE-PACK.md`.
2. **R5 external qualification** — Adobe Audition (macOS/Windows), multi-browser headed matrix, screen-reader tour, usability study: `BLOCKED_EXTERNAL_ACTION`.
3. **AUDIT-012 Cloudflare D1 list metadata** — `num_tables` listing may disagree with `sqlite_master`; schema retained; platform metadata investigation remains external.
4. **Pre-existing CI noise on `main` (non-blocking for Staging)** — Platform API job missing `@typescript/typescript-linux-x64`; cargo-deny advisory DB CVSS 4.0 parse failure; optional container release-manifest path. Not introduced by audit closure; not required for Staging tip.

## Closed / no longer residual

- Staging ≠ tip — tip `6670c3e` deployed; freshness `EXACT_MAIN_MATCH`.
- AUDIT-009 dual lockfiles — Bun primary + CI policy enforced; dual use documented.
- AUDIT-011 first orchestration slice — extracted with equal-behavior tests (full App monolith rewrite still out of scope).
