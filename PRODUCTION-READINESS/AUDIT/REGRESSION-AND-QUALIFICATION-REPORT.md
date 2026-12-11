# Regression and Qualification Report — Full Audit Closure + Post-Follow-Through

**Generated:** 2026-12-11T18:35Z (units) · **Updated:** 2026-12-11T18:55Z (Staging tip + browser)  
**Deployed Staging SHA:** `6670c3ee95a42426eb6c9c8e1cd512ac25d6a25a`  
**Freshness:** `EXACT_MAIN_MATCH`

## Commands and results

### Package manager policy (AUDIT-009)
```text
$ node scripts/check-package-manager-policy.mjs
AUDIT-009 package-manager policy check PASSED (Bun primary; dual lockfiles documented).
```

### D1 schema helper (AUDIT-012)
```text
$ node scripts/d1-schema-table-count.mjs --query-sql
# authoritative sqlite_master SELECT (read-only) — PASS
```

### Targeted unit suite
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
# + cepJobLifecycle + layoutUtils → pass
```

### Staging freshness
```text
$ node scripts/check-staging-freshness.mjs \
    --expected 6670c3ee95a42426eb6c9c8e1cd512ac25d6a25a \
    --deployed 6670c3ee95a42426eb6c9c8e1cd512ac25d6a25a
# → ok:true reason:EXACT_MAIN_MATCH
```

### Staging HTTP (tip `6670c3e`)
| Probe | Result |
|---|---|
| `GET /` `/projects` `/studio` | 200 + CSP `connect-src 'self'` |
| Companion `/api/v2/companion/health` | 404 |
| Shahab `/api/shahab/runtime-status` | 404 |
| Frontend + Backend `/healthz` | HEALTHY |
| Workflow deploy | `48851249611` SUCCESS; FE `933f1465-…` BE `9f567c0f-…` |

### Staging browser re-prove (AUDIT-001 / AUDIT-007) — 2026-12-11

Against `https://audiocode-frontend-staging.bijanbijane-1.workers.dev`:

| Check | Result | Observed |
|---|---|---|
| AUDIT-001 Companion honesty | **PASS** | Settings → Advanced → Companion diagnostic: status **"این میزبان پشتیبانی نمی‌کند"**; banner states public cloud host does not support Local Companion; Browser ONNX/WASM path only; re-check disabled |
| AUDIT-007 Shahab host gate | **PASS** | Zero requests to `/api/shahab/*` or `/api/v2/companion/*` during load + 25s idle; Studio shows Browser-local model readiness (not fatal HTTP crash) |
| Network spam | **PASS** | No high-frequency companion/Shahab polling |

Evidence screenshots: `PRODUCTION-READINESS/AUDIT/evidence/post-closure-2026-12-11/`  
Session video artifact: `/opt/cursor/artifacts/audit001-007-staging-companion-shahab.webm`

Residual observations (non-blocking for closure):
- Audition capability matrix row badges “قرارداد تأییدشده” can be misread as runtime availability (contract vs host).
- CSP blocks an inline script hash on load; UI still functional.
- Shahab “ready” amber banner + “ONNX session not initialized” wording is slightly confusing.

### Playwright Chromium product journeys
| Journey | Status |
|---|---|
| Full headed multi-browser / SR / Adobe | BLOCKED_EXTERNAL_ACTION |

## Disposition summary

| ID | Status |
|---|---|
| AUDIT-001 | VERIFIED_CLOSED (units + Staging browser) |
| AUDIT-002…006 | VERIFIED_CLOSED |
| AUDIT-007 | VERIFIED_CLOSED (units + Staging browser/network) |
| AUDIT-008…011 | VERIFIED_CLOSED |
| AUDIT-012 | NOT_APPLICABLE_WITH_EVIDENCE (schema); list metadata BLOCKED_EXTERNAL |
| R5 | BLOCKED_EXTERNAL_ACTION |
| Production deploy | STOPPED — Level-3 required |
