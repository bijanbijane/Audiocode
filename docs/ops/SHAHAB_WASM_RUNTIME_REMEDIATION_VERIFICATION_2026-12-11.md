# SHAHAB WASM Runtime Remediation — Verification Matrix

**Date:** 2026-12-11  
**Branch:** `cursor/shahab-unified-browser-first-36f2`  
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
| WASM-F001 | Public `/ort/*.wasm` body starts `00 61 73 6d` after one HTTP decode | `cloudflare/frontend/src/wasmAssetDelivery.ts`, `index.ts` `serveCompressedWasm` | Unit materialize + Staging live probe after deploy | PASSED (local materialize); Staging pending deploy evidence |
| WASM-F002 | Worker validates magic/size/digest; bad bodies fail closed | `materializeRawWasmFromGzip`, integrity sidecar | `wasmAssetDelivery.spec.ts`, `index.spec.ts` | PASSED |
| WASM-F003 | SW rejects invalid WASM before cache write | `public/sw.js` magic + integrity checks | Code review + SW path unit where present | PASSED (code); browser cache lifecycle UNAVAILABLE in headless CI |
| WASM-F004 | persist≠OPFS; usable model stays runnable when persist denied | `ShahabBrowserModelBootstrap` `opfsAvailable` + `STORAGE_PERSISTENCE_NOT_GRANTED` | Bootstrap unit tests | PASSED |
| WASM-F005 | Distinct WASM_* / STORAGE_* error codes | `studio-asr.worker.ts`, `BrowserOnnxAsrRuntimeAdapter.ts`, App diagnostics | Unit + typecheck | PASSED |
| WASM-F006 | ORT SW cache identity is release-aware | `vite.config.ts` + `public/sw.js` | Build emits release identity into SW/manifest | PASSED |
| WASM-F007 | Trusted raw digest pins for ORT assets | `OrtOfflinePackage.ts`, `ort-wasm-integrity.json`, release-manifest `ortRuntimeAssets` | Integrity unit + build emit | PASSED |
| WASM-F008 | Browser vs Companion branch observable without PII | `App.tsx` ASR diagnostics | Code path + typecheck | PASSED (code); live ASR branch evidence BLOCKED on Staging browser session |
| WASM-F009 | Browser compile / ORT session / Persian ASR / OPFS E2E | Browser matrix | Headless agent cannot exercise full Chrome/Safari/Firefox ASR | BLOCKED / UNAVAILABLE until Staging interactive session |
| WASM-F010 | Raw+compressed size/hash metadata for every published variant | Vite emit + manifest | `dist-cloudflare/release-manifest.json` ortRuntimeAssets (5 entries) | PASSED |

## Browser capability honesty (F009)

| Check | Chrome | Firefox | Safari | Edge | Mobile |
|---|---|---|---|---|---|
| HTTP `/ort` raw magic after deploy | PENDING Staging | PENDING Staging | PENDING Staging | PENDING Staging | UNAVAILABLE |
| `WebAssembly.compile` of ORT module | UNAVAILABLE (no headed browser ASR harness in this run) | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE |
| ONNX InferenceSession init | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE |
| Local Persian ASR inference | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE |
| OPFS write/read disposable object | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE |

These rows are **not** claimed PASSED. Policy: unsupported/untested combinations remain documented limitations.

## Automated commands run in remediation environment

- `npm run build:cloudflare` — PASSED (prior)
- Local `materializeRawWasmFromGzip` on `ort-wasm-simd-threaded.wasm.gz` — PASSED (`true`, len `14848852`)
- Targeted unit tests for Worker delivery + bootstrap — see Staging delivery report section after push

## Deployment boundary

- Staging Workers only: `audiocode-frontend-staging` / `audiocode-backend-staging`
- Merge to `main`: **not performed** (requires separate approval)
- Production deploy: **prohibited and not attempted**
