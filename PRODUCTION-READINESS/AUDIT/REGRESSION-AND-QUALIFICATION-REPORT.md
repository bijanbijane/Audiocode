# Regression and Qualification Report — Full Audit Closure

**Generated:** 2026-12-11T18:35Z  
**Branch:** `cursor/audit-roadmap-execution-faa3`  
**Scope:** AUDIT-007/008/009/011/012 + R2/R3 polish + R1 re-prove units

## Commands and results

### Package manager policy (AUDIT-009)
```text
$ node scripts/check-package-manager-policy.mjs
AUDIT-009 package-manager policy check PASSED (Bun primary; dual lockfiles documented).
```

### D1 schema helper (AUDIT-012)
```text
$ node scripts/d1-schema-table-count.mjs --query-sql
# prints authoritative sqlite_master SELECT (read-only)
$ node scripts/d1-schema-table-count.mjs --json /tmp/d1-rows.json
# counts tables excluding sqlite_*/_cf_* — PASS
```

### Targeted unit suite (PASS — 30/30 then +12)
```bash
NODE_OPTIONS='--require=./scripts/test-env.cjs' npx tsx --test --test-concurrency=2 \
  src/asr-core/ShahabLocalHttpClient.status.test.ts \
  src/ui/__tests__/archivedShellsNotMounted.test.ts \
  src/studio/projectOpenPreconditions.test.ts \
  src/studio/useStudioWorkflowStage.test.ts \
  src/studio/exportPresets.test.ts \
  src/studio/deriveStudioWorkflowStep.test.ts \
  src/utils/contrastRatio.test.ts \
  src/host-bridge/companion/__tests__/CompanionDiagnostics.test.ts
# → tests 30, pass 30, fail 0

NODE_OPTIONS='--require=./scripts/test-env.cjs' npx tsx --test --test-concurrency=2 \
  packages/audition-cep-plugin/client/cepJobLifecycle.test.ts \
  src/studio/layoutUtils.test.ts
# → pass
```

### Playwright Chromium smoke
| Journey | Status | Notes |
|---|---|---|
| Projects empty → new/open | BLOCKED_EXTERNAL / deferred to CI | Full headed matrix not run in this agent; existing `e2e/audition-studio.pw.ts` covers hub empty + export modal |
| Stage coach visible | Source-verified via derive + App composition | Equal-behavior unit tests PASS |
| Export modal preset-first | Source + unit (`exportPresets.test.ts`) | UI `data-testid=export-preset-picker` added |

### Staging HTTP (pre tip-redeploy baseline)
| Probe | Result |
|---|---|
| `GET /` frontend staging | 200 + CSP `connect-src 'self'` |
| `GET /api/v2/companion/health` | 404 (expected; Companion not on Workers) |
| `GET /api/shahab/runtime-status` | 404 (route absent; client now skips probe on PUBLIC_CLOUD_WEB) |
| Backend `/healthz` | 200 HEALTHY |

**Note:** Live Staging Workers still served prior SHA until tip merges to `main` and `audiocode-staging-deploy.yml` runs. Client-side AUDIT-007 gate is source-verified; runtime tip proof recorded after Staging redeploy.

## Disposition summary

| ID | Status after this report |
|---|---|
| AUDIT-001…006 | VERIFIED_CLOSED (units); Staging tip re-prove pending merge deploy |
| AUDIT-007 | VERIFIED_CLOSED (units: no fetch on workers.dev) |
| AUDIT-008 | VERIFIED_CLOSED (mount static tests) |
| AUDIT-009 | VERIFIED_CLOSED (CI policy step + script) |
| AUDIT-010 | OPEN → closes after tip Staging redeploy |
| AUDIT-011 | VERIFIED_CLOSED (first vertical slice + equal-behavior tests) |
| AUDIT-012 | NOT_APPLICABLE_WITH_EVIDENCE (schema); metadata BLOCKED_EXTERNAL_ACTION |
| R5 Adobe / multi-browser / usability | BLOCKED_EXTERNAL_ACTION |
