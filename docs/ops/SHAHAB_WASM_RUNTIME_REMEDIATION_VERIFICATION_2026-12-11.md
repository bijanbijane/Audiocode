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
| WASM-F003 | SW rejects invalid WASM before cache write | `public/sw.js` | Code + release identity | **PASSED** (code); full SW lifecycle UNAVAILABLE |
| WASM-F004 | persist≠OPFS; usable model stays runnable when persist denied | `ShahabBrowserModelBootstrap` | Unit tests | **PASSED** |
| WASM-F005 | Distinct WASM_* / STORAGE_* error codes | worker + adapter + App | Unit + typecheck | **PASSED** |
| WASM-F006 | ORT SW cache identity is release-aware | vite + SW | Build emit | **PASSED** |
| WASM-F007 | Trusted raw digest pins | OrtOfflinePackage + integrity sidecar | Unit + manifest | **PASSED** |
| WASM-F008 | Branch diagnostics without PII | App ASR path | Code | **PASSED** (code) |
| WASM-F009 | Browser compile / ORT / ASR / OPFS | Chromium Playwright on Staging | Compile+OPFS PASSED; InferenceSession/ASR UNAVAILABLE | **PARTIALLY VERIFIED** |
| WASM-F010 | Raw+compressed metadata | release-manifest `ortRuntimeAssets` | Build + live manifest (5) | **PASSED** |

## Browser capability honesty (F009)

| Check | Chrome | Firefox | Safari | Edge | Mobile |
|---|---|---|---|---|---|
| HTTP `/ort` raw magic | **PASSED** (`0061736d`, threaded 14848852 B, jsep 29520971 B) | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE |
| `WebAssembly.compile` | **PASSED** (threaded + jsep in Chromium) | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE |
| ONNX InferenceSession | UNAVAILABLE (no model loaded) | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE |
| Local Persian ASR | UNAVAILABLE (model install not executed) | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE |
| OPFS disposable R/W | **PASSED** (temp dir write/read/delete only) | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE |

Note: Chromium may negotiate edge `Content-Encoding: zstd`; after ordinary HTTP decode the body is raw WASM (compile succeeds). Curl without zstd Accept-Encoding observed no Content-Encoding and magic `0061736d`.

## Automated commands

- `npm run typecheck` — PASSED  
- `npx vitest run cloudflare/frontend/src/wasmAssetDelivery.spec.ts cloudflare/frontend/src/index.spec.ts` — PASSED (20)  
- `npx tsx --test backend/src/cloudflare-frontend.test.ts …` — PASSED  
- Chromium Staging compile + OPFS — PASSED (artifact `/opt/cursor/artifacts/f009-staging-verify.png`)

## Deployment boundary

- Staging Workers only  
- Merge to `main`: performed as part of plan Phase 8  
- Production: not modified  
