# Remaining Risks and Blockers

1. **Staging ≠ branch tip** — Client remediations require Frontend Worker deploy of `cursor/audit-roadmap-execution-faa3` before runtime UX claims.
2. **Production deploy** — Not authorized by this mandate; Staging-only ops unless separately approved.
3. **AUDIT-011 App.tsx monolith** — Deferred vertical extraction to avoid regression without broader test harness.
4. **AUDIT-012 D1 metadata** — Cloudflare listing `num_tables=0` vs sqlite_master; investigate via Cloudflare support/API, do not mutate schema for display.
5. **AUDIT-009 dual lockfiles** — Documented; CI single-PM enforcement still open.
6. **R5 Adobe / multi-browser / usability** — External environments required.
7. **CEP runtime** — Lifecycle unit-tested; live Adobe Audition panel not exercised here.
