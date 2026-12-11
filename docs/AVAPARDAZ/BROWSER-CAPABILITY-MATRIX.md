# ماتریس قابلیت‌های مرورگر، Worker و WASM (جاری — AUD-08)

**مأموریت:** `AVP-P00-001` / remediation `AC-08-010`  
**تاریخ بازتولید:** `2026-12-10`  
**Commit SHA (base AUD-08):** `bf36525817b04c5f91a8a3d20ee8ddc0bfd0eb81`  
**Evidence commands:**
- `node scripts/check-browser-capability-matrix.mjs`
- `node -e "console.log(require('./package.json').dependencies['onnxruntime-web'])"`
- `test -f src/asr-core/BrowserOnnxAsrRuntimeAdapter.ts`
- `npx playwright test --project=chromium-desktop e2e/runtime-capability-smoke.pw.ts`

**Snapshot تاریخی (بازنویسی‌نشده):** `docs/AVAPARDAZ/snapshots/BROWSER-CAPABILITY-MATRIX.pre-aud08-bf36525.md`

---

## سطوح وضعیت (جدا)

| سطح | تعریف |
| --- | --- |
| `implemented` | مسیر کد در ریپو وجود دارد |
| `installable` | وابستگی در `package.json` نصب‌پذیر است |
| `runtime-ready` | سرور/SW دارایی لازم را سرو می‌کند |
| `inference-verified` | شواهد استنتاج محلی (تست خودکار یا ثبت‌شده) |
| `release-qualified` | smoke + gate ماتریس برای انتشار |

## onnxruntime-web (وضعیت جاری)

| فیلد | مقدار |
| --- | --- |
| package.json | `onnxruntime-web@^1.31.1` — **installed / active dependency** |
| Adapter | `src/asr-core/BrowserOnnxAsrRuntimeAdapter.ts` — **implemented** |
| Worker provider | `src/ai-engine/asr/WebWorkerOrtRuntimeProvider.ts` — **implemented** |
| Asset path | `/ort/` served by Vite plugin + Express; SW cache `avapardaz-ort-v1.31.1` — **runtime-ready** |
| Integrity | `src/runtime/OrtOfflinePackage.ts` pin + fail-closed — **implemented** |
| First-run model install | **Path B:** requires local Express/Companion prepare endpoint (`LOCAL_MODEL_PROVIDER_REQUIRED`); post-verify inference is local OPFS/ORT — see AC-08-005 |
| Stale claim | ~~«غیرفعال به‌علت نبود onnxruntime-web»~~ — **removed** (historical snapshot only) |

## جدول قابلیت‌ها

| قابلیت | Detection | Implementation | App consumer | Tier | Fallback |
| --- | --- | --- | --- | --- | --- |
| Dedicated Web Workers | `typeof Worker` | `ioBroker.worker.ts`, ASR workers | StorageBroker / Studio ASR | `implemented` → `runtime-ready` | Main-thread memory fallback |
| SharedArrayBuffer | `crossOriginIsolated` | `SharedRingBuffer.ts` | gated shells | `implemented` | MessagePort |
| WebAssembly / SIMD | ORT env + WASM | `onnxruntime-web` WASM under `/ort/` | Browser ONNX ASR | `installable` + `runtime-ready` | single-thread WASM |
| WebGPU | `navigator.gpu` | probe in ResilientAiRuntime | bootstrap telemetry | `implemented` | WASM CPU |
| OPFS | `navigator.storage.getDirectory` | lifecycle + broker | model/cache | `runtime-ready` | memory Map |
| Cache Storage / SW | `caches` | `public/sw.js`, `OfflineFirstServiceWorker.ts` | bootstrap register | `runtime-ready` | 503 offline miss |
| Audio decode | AudioContext | import / decodeAudioData | studio import | `runtime-ready` | error surfaced |
| Local ASR inference | model snapshot + ORT | BrowserOnnx + Companion | App ASR workflow | `inference-verified` (unit/e2e subset) | typed MODEL_NOT_INSTALLED / LOCAL_MODEL_PROVIDER_REQUIRED |

## Browser versions (qualification targets)

| Browser | Automated project | Physical gate | Release claim |
| --- | --- | --- | --- |
| Chromium Desktop | `chromium-desktop` smoke **REQUIRED** | optional | may be `release-qualified` when smoke green |
| Firefox Desktop | `firefox-desktop` when binary present else **NOT RUN** | checklist in `BROWSER-SUPPORT-TIER-MATRIX.md` | not auto-qualified |
| WebKit / Safari | `webkit-desktop` when binary present else **NOT RUN** | **REQUIRED** / status **NOT RUN** | do not claim Safari release-qualified until gate PASS |

See also: `docs/AVAPARDAZ/BROWSER-SUPPORT-TIER-MATRIX.md`.
