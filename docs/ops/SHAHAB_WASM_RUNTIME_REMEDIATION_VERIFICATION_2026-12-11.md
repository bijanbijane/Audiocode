# SHAHAB WASM Runtime Remediation — Verification Matrix

**Date:** 2026-12-11  
**Branch:** `cursor/wasm-runtime-remediation-9baa`  
**Mandate:** `AUDIOCODE_SHAHAB_WASM_RUNTIME_REMEDIATION_EXECUTION_MANDATE.md`  
**Production:** untouched

## Status legend

| Status | Meaning |
|---|---|
| PASSED | Executed with evidence |
| FAILED | Executed and failed |
| SKIPPED | Intentionally not run |
| UNAVAILABLE | Environment cannot run the check |
| BLOCKED | Depends on another unmet precondition |

## Finding verification

| ID | Criterion | Implementation | Verification | Result |
|---|---|---|---|---|
| WASM-F001 | Public `/ort/*.wasm` body starts `00 61 73 6d` after one HTTP decode | `wasmAssetDelivery.ts`, `serveCompressedWasm` | Staging Chromium + curl | **PASSED** |
| WASM-F002 | Worker validates magic/size/digest; bad bodies fail closed | `materializeRawWasmFromGzip` | vitest + backend contract tests | **PASSED** |
| WASM-F003 | SW rejects invalid WASM before cache write | `public/sw.js` + `OfflineFirstServiceWorker.ts` | Unit (reject GZIP before cache) + Staging SW asset | **PASSED** |
| WASM-F004 | persist≠OPFS; usable model stays runnable when persist denied | `ShahabBrowserModelBootstrap` | Unit tests | **PASSED** |
| WASM-F005 | Distinct WASM_* / STORAGE_* error codes | worker + adapter + App | Unit + typecheck | **PASSED** |
| WASM-F006 | ORT SW cache identity is release-aware | vite + SW `resolveOrtCacheName` | Build emit + unit + live `serviceWorkerCacheVersion` | **PASSED** |
| WASM-F007 | Trusted raw digest pins | OrtOfflinePackage default pins + manifest | Unit + live Staging headers | **PASSED** |
| WASM-F008 | Branch diagnostics without PII | `RuntimeBranchObservability` + adapter emits | Unit | **PASSED** |
| WASM-F009 | Browser compile / ORT / ASR / OPFS | `e2e/shahab-wasm-runtime.pw.ts` on Staging | Compile+digest+OPFS PASSED; InferenceSession/ASR **BLOCKED — WITH EVIDENCE** (no local model) | **PARTIALLY VERIFIED** |
| WASM-F010 | Raw+compressed metadata | release-manifest `ortRuntimeAssets` | Build + live manifest (5) | **PASSED** |

## Browser capability honesty (F009)

| Check | Chrome | Firefox | Safari | Edge | Mobile |
|---|---|---|---|---|---|
| HTTP `/ort` raw magic | **PASSED** (`0061736d`, threaded 14848852 B, jsep 29520971 B) | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE |
| `WebAssembly.compile` | **PASSED** (threaded + jsep in Chromium) | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE |
| ONNX InferenceSession | **BLOCKED — WITH EVIDENCE** (no verified local Shenava model in browser under test) | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE |
| Local Persian ASR | **BLOCKED — WITH EVIDENCE** (same model precondition) | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE |
| OPFS disposable R/W | **PASSED** (`e2e/shahab-wasm-runtime.pw.ts`) | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE |

Note: Staging Worker returns raw WASM (`X-Avapardaz-Wasm-Representation: raw`, no `Content-Encoding: gzip`). Curl and Chromium both observe magic `0061736d` and trusted SHA-256 `5ab83617…ff8f`.

## Automated commands

- `npx vitest run cloudflare/frontend/src/wasmAssetDelivery.spec.ts cloudflare/frontend/src/index.spec.ts` — PASSED (20)  
- `npx tsx --test backend/src/cloudflare-frontend.test.ts` — PASSED (6)  
- `npx tsx --test src/runtime/OrtOfflinePackage*.test.ts src/sw/OfflineFirstServiceWorker.test.ts src/runtime/RuntimeBranchObservability.test.ts src/lifecycle/ShahabBrowserModelBootstrap.test.ts` — PASSED (25)  
- `PLAYWRIGHT_BASE_URL=https://audiocode-frontend-staging.bijanbijane-1.workers.dev npx playwright test -c playwright.staging.config.ts shahab-wasm-runtime` — PASSED (2)

## Deployment boundary

- Staging Workers only (`audiocode-frontend-staging` / `audiocode-backend-staging`)  
- Merge to `main`: authorized; Production untouched  

