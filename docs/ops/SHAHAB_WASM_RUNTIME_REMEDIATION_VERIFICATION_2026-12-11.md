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
| WASM-F001 | Public `/ort/*.wasm` body starts `00 61 73 6d` after one HTTP decode | `cloudflare/frontend/src/wasmAssetDelivery.ts`, `index.ts` `serveCompressedWasm` | Unit materialize + Staging live probe after deploy | PASSED (local + Staging live; see Staging section) |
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
| HTTP `/ort` raw magic after deploy | PASSED (curl UA Chrome-like against Staging; all 4 variants) | UNAVAILABLE (no Firefox client in this run) | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE |
| `WebAssembly.compile` of ORT module | PASSED via Node `WebAssembly.compile` on Staging bytes (`ort-wasm-simd-threaded.wasm`); headed Chrome compile UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE |
| ONNX InferenceSession init | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE |
| Local Persian ASR inference | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE |
| OPFS write/read disposable object | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE | UNAVAILABLE |

Browser ASR / OPFS interactive rows remain **not** claimed PASSED.

## Automated commands run in remediation environment

- `npm run typecheck` — PASSED
- `npx vitest run cloudflare/frontend/src/wasmAssetDelivery.spec.ts cloudflare/frontend/src/index.spec.ts` — PASSED (20)
- `npx tsx --test src/lifecycle/ShahabBrowserModelBootstrap.test.ts src/runtime/OrtOfflinePackage.integrity.test.ts cloudflare/frontend/src/index.test.ts` — PASSED
- `npm run build:cloudflare` — PASSED
- Local `materializeRawWasmFromGzip` on `ort-wasm-simd-threaded.wasm.gz` — PASSED (`true`, len `14848852`)

## Staging runtime evidence (2026-12-11)

- **Worker:** `audiocode-frontend-staging`
- **Deployed commit:** `b2ca12c67a43fd888f508c85bce256cdb52e2464` (matches `/release-manifest.json` `gitSha`)
- **Deploy modified_on:** `2026-12-11T17:08:16.736906Z`
- **Backend staging:** not redeployed by this remediation (`modified_on` remained `2026-12-11T17:02:46Z`)
- **Live `/ort` probes:** all four variants HTTP 200, `Content-Type: application/wasm`, **no** `Content-Encoding`, magic `0061736d`:
  - `ort-wasm-simd-threaded.wasm` — 14,848,852 B
  - `ort-wasm-simd-threaded.jsep.wasm` — 29,520,971 B
  - `ort-wasm-simd-threaded.jspi.wasm` — 17,920,659 B
  - `ort-wasm-simd-threaded.asyncify.wasm` — 28,747,738 B
- **`WebAssembly.compile`** on Staging threaded bytes — PASSED (Node)

## Deployment boundary

- Staging Frontend Worker only for this release; Staging Backend untouched by this deploy
- Merge to `main`: **not performed** (requires separate approval)
- Production deploy: **prohibited and not attempted** (Production Worker names returned 404 / not modified)
