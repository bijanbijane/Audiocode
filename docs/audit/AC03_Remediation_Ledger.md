# AC-03 Remediation Ledger

**Branch:** `cursor/audit-handoff-workflow-hardening-f277`  
**Closure commit:** `05e2955fd73b66970a3bc835e0e4095b679a5159`  
**Push:** local commit is ready; `git push` failed because the GitHub token on this machine is invalid (`Invalid username or token`).

| ID | Status | Evidence |
|---|---|---|
| AC-03-001 | CLOSED | `HamtaBenchmarkRouteSecurity` + `AudioApiSecurityGuard` on `/api/v1/benchmark/hamta`; 401/403 tests |
| AC-03-002 | CLOSED | actors bound from principal; Gold approve route uses `reviewerId=principal.subject`; self-approval/synthetic still rejected by suite |
| AC-03-003 | CLOSED_WITH_LIMIT | execute returns `NOT_MEASURED_NO_GOLD_CORPUS_ON_DISK` until approved gold exists |
| AC-03-004 | CLOSED_WITH_LIMIT | `WordAlignmentCapability.supportsWordTimestamps=false` + segment-level onboarding copy |
| AC-03-005 | CLOSED_WITH_LIMIT | `docs/audit/AuditionHostValidationMatrix.md` — `NOT_TESTED_ON_PHYSICAL_HOST` |
| AC-03-006 | CLOSED_WITH_LIMIT | `scripts/verify-ci-billing-workaround.md` local verify; billing blocks remote Actions before steps |
| AC-03-007 | CLOSED | `FeatureReleaseTargetRegistry` |
| AC-03-008 | CLOSED | lab tabs hidden unless lab opt-in; registry test |
| AC-03-009 | CLOSED | PRODUCT-INTEGRATION-STATUS superseded banner; capability docs pointed at current code |
| AC-03-010 | CLOSED_WITH_LIMIT | `docs/product/ResearchBrief_AVAPARDAZ.md` marked UNVALIDATED |
| AC-03-011 | CLOSED | `SmartEditOwnership` — HTTP smart-edit is non-authoritative for Studio |
| AC-03-012 | CLOSED | this ledger + `docs/audit/CloudWorkspaceSync.md`; Mac clone not in this workspace |
| AC-03-013 | CLOSED | `BenchmarkProvenanceGuard` refuses cross-manifest WER attribution |
| AC-03-014 | CLOSED_WITH_LIMIT | `DiarizationQualityClaim` controlled-fixture only |

## Honest limits

- No bundled CTC weights ⇒ no production word-level claim.
- No approved gold corpus in-repo ⇒ alignment accuracy stays NOT_MEASURED.
- No physical Audition/macOS/Windows run in this environment.
- Remote CI remains billing-blocked.
- Research personas are inferred, not interviewed.
- Diarization metrics must not be generalized past fixtures.
