# R1 Independent Verification Evidence

**Date:** 2026-12-11  
**Verifier:** Autonomous remediation agent (this session)  
**Base commit under review:** `764ee41` plus follow-on roadmap commits on `cursor/audit-roadmap-execution-faa3`

## Method

1. Re-read forensic audit R1 requirements.
2. Inspect implementation files (not prior agent claims alone).
3. Re-run targeted unit tests.
4. Probe live Staging HTTP endpoints (read-only).

## Results

| Finding | Root cause (confirmed) | Implementation | Tests | Live Staging | Status |
|---|---|---|---|---|---|
| AUDIT-001 | Same-origin Companion default on Workers with no route + CSP blocks loopback | `detectCompanionHostCapability` rejects PUBLIC_CLOUD_WEB same-origin/loopback; UI banner; Shahab 404 soft-handled | CompanionDiagnostics 14-suite subset PASS | `/api/v2/companion/health` → 404 JSON; CSP connect-src self | VERIFIED |
| AUDIT-002 | Poll catch re-enabled Start while jobId retained | `cepJobLifecycle.js` + app.js applyJobLifecycle | cepJobLifecycle.test.ts PASS | N/A (CEP host) | VERIFIED |
| AUDIT-003 | (already fixed pre-branch) mouse-only sash | separator + keyboard helper | studioSplitSash.test.ts PASS | N/A | VERIFIED |
| AUDIT-004 | Tabs lacked controls/panels/labels | HTML ARIA + keydown | static inspection | N/A | VERIFIED |
| AUDIT-005 | Historical logs disabled | wrangler observability enabled | config inspection | config present; live dashboard not re-asserted | VERIFIED (config) |
| AUDIT-006 | Dense primary toolbar | Layers/Pauses in advanced tools | static inspection | N/A until frontend deploy | VERIFIED (source) |

## Commands executed

```bash
NODE_OPTIONS='--require=./scripts/test-env.cjs' ./node_modules/.bin/tsx --test \
  src/host-bridge/companion/__tests__/CompanionDiagnostics.test.ts \
  packages/audition-cep-plugin/client/cepJobLifecycle.test.ts \
  src/ui/accessibility/studioSplitSash.test.ts
# → 14 pass / 0 fail

curl Staging /api/v2/companion/health → 404
curl Staging /api/shahab/runtime-status → 404
```
