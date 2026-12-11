# R1 Remediation Status

**Source audit:** `AUDIOCODE-ULTIMATE-PRODUCT-DESIGN-FORENSIC-AUDIT.md`  
**Audit ID:** AUDIOCODE-ULTIMATE-PRODUCT-DESIGN-2026-12-11  
**Remediation branch:** `cursor/r1-product-audit-remediation-faa3`  
**Baseline HEAD at start:** `c099cbc6b339b1d1022090226f6bb155aec502b0`  
**Scope:** R1 P1/P2 only (no R2–R5 IA redesign; no Production deploy)

| ID | Severity | Status | Notes |
|---|---|---|---|
| AUDIT-001 | P1 | fixed | Host capability gating in `CompanionDiagnostics.ts`; public Cloudflare web rejects same-origin/loopback Companion; UI banner + Browser-local messaging; Shahab `/runtime-status` 404 soft-handled |
| AUDIT-002 | P2 | fixed | CEP `cepJobLifecycle.js` state machine; poll transport errors keep `activeJobId`, Start locked, Retry + Cancel + bounded backoff |
| AUDIT-003 | P2 | verified_closed | Keyboard splitter already present: `role=separator`, `tabIndex=0`, Arrow/Home/End via `studioSplitSash.ts` + unit tests |
| AUDIT-004 | P2 | fixed | CEP tabs: stable ids, `aria-controls`, `role=tabpanel`, Arrow/Home/End; labeled search/replace |
| AUDIT-005 | P2 | verified_closed | Staging wrangler frontend+backend `[observability] enabled = true` with `head_sampling_rate = 1` (no audio/token capture in app code) |
| AUDIT-006 | P2 | fixed | Transcript Layers + Pause markers moved into advanced Text Tools popover; primary toolbar keeps search / word mode / ASR CTA |
| AUDIT-007..012 | P3 | deferred | Out of R1 scope (Shahab 404 soft-handled as adjacent to 001) |

Privacy constraint: Companion audio is never proxied through Cloudflare Workers. Browser ONNX/WASM remains the Staging Web ASR path.
