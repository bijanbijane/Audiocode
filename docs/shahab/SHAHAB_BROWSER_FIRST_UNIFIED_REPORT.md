# SHAHAB Unified Browser-First — Evidence Report

**Branch:** `cursor/shahab-unified-browser-first-36f2`  
**Base HEAD (pre-change):** `869bbd1237aa0e3fa8f5a7dabbb81327fe3e145a`  
**Overall status:** `PARTIALLY VERIFIED`

Browser-first product wiring, UX CTA, OPFS auto-prep, and HAMTA revision binding are implemented and covered by unit/typecheck/build evidence. Cloudflare static bundle browser smoke confirmed primary CTA «مرحله بعدی», SHAHAB prep strip (honest FAILED on HTTP 501 without Express), and supporting copy. Real pinned Shenava-Roryh Browser-WASM end-to-end inference remains **UNVERIFIED / BLOCKED** (prepare endpoint needs Express artifact router; static serve returns 501). Local Vite middleware SPA still whitescreens on Node built-in imports (pre-existing; Cloudflare stub path is the verified browser surface).

---

## 1. Scope executed

| Slice | Status |
|---|---|
| Repo bootstrap (Audiocode clone + branch) | COMPLETED |
| Call-path audit (Model→Runtime→ASR→HAMTA) | COMPLETED |
| Shell-load OPFS auto-prep + status strip | COMPLETED (unit + typecheck) |
| Primary CTA «مرحله بعدی» | COMPLETED (code + UI wiring) |
| Browser-first AUTO_LOCAL routing | COMPLETED (unit) |
| Auto HAMTA + revision guards | COMPLETED (unit) |
| Real Browser ASR on pinned Rizeh | BLOCKED / UNAVAILABLE in this env |

## 2. Architecture delta (verified in source)

1. **`ShahabBrowserModelBootstrap`** — shell-load CHECKING → READY/DEGRADED/FAILED; reuses `installShenavaRizehInBrowser` + OPFS lifecycle; never READY on partial/hash-fail; `navigator.storage.persist()` denial → DEGRADED.
2. **`App.tsx`** — mounts bootstrap after `modelManager.initialize()`; CTA gates on prep; `preferNativeCompanionWhenReady: false`.
3. **`TranscriptPanel`** — primary CTA «مرحله بعدی» + SHAHAB copy; installer / sample / acoustic / HAMTA manual relocated under Advanced.
4. **HAMTA** — App wrapper now calls `studio/applyHamtaToAsrTokens` so `ensureTranscriptVersionForAlignment` binds `tr_raw_`/`tr_v*` revisions; fail-open preserves ASR tokens.
5. **Companion** — retained as Advanced/fallback (`preferNativeCompanionWhenReady: true` still selects Companion in resolver tests).

## 3. Companion dependency (precise)

| Concern | Companion / Express required? |
|---|---|
| Browser inference after verified OPFS install | **No** |
| First-run model download (`/api/v1/local-models/shenava-rizen/prepare`) | **Yes** (local Express artifact router / Path B prerequisite) |
| Native Sherpa runtime | Optional Advanced path only |

## 4. Tests run (actual)

```text
npm run typecheck                          → PASS
npm run build                              → PASS
tsx --test:
  ShahabBrowserModelBootstrap.test.ts      → PASS (8)
  NativeFirstRuntimeResolver.test.ts       → PASS (3)
  applyHamtaToAsrTokens.revision.test.ts   → PASS (3)
  runStudioLocalAsr.test.ts                → PASS (1)
```

## 5. Acceptance matrix

| Requirement | Evidence | Verdict |
|---|---|---|
| Auto model prep on shell load | `ShahabBrowserModelBootstrap` + App mount effect | PASS (unit) |
| Persist across reload / integrity gate | READY only with `activeModel`; partial → repair | PASS (unit) |
| Primary CTA «مرحله بعدی» | `data-primary-cta="marhale-baadi"` in TranscriptPanel | PASS (code) |
| Browser-first when READY | `preferNativeCompanionWhenReady: false` + resolver tests | PASS (unit) |
| Auto HAMTA after transcript | App → `applyHamtaToAsrTokensCore` + StudioWorkflowController | PASS (unit/wiring) |
| No fabricated word timestamps / revision honesty | Rejects Date.now surrogate when registry wired; SEGMENT/DEGRADED path preserved | PASS (unit) |
| Real Browser Rizeh ASR E2E | Static CF bundle smoke: CTA+prep strip PASS; prepare HTTP 501 without Express | BLOCKED (ASR) / PASS (UI smoke) |

## 6. Timestamp honesty

- Native SEGMENT policy unchanged (roadmap §10.8).
- Whisper proportional word times remain non-primary; primary path uses Browser ONNX evidence capability matrix via `applyHamtaToAsrTokens`.
- No new human-gold accuracy claims.

## 7. Security skim

- Primary path remains local-only (`requestedCloudMode: false`; cloud blocked in `UnifiedLocalAsrWorkflowService`).
- No silent audio/transcript cloud upload added.
- Model IDs / ONNX metadata not renamed to “SHAHAB”.

## 8. Docs updated

- `docs/shahab/SHAHAB_PRODUCT_ROADMAP.md` §10.8 / §10.9 item 4 — browser-first AUTO_LOCAL.
- This report.

## 9. Non-goals honored

- No production deploy / DNS / schema migration.
- Companion / backend not deleted.
- No PR opened by this agent unless requested.

## 10. Residual risks / next gate

1. Exercise pinned `model.int8.onnx` via real Browser-WASM session and record tensor/frame-stride evidence.
2. Playwright shell→prep→import→CTA→transcript→HAMTA against Express with artifacts present.
3. Confirm multi-tab OPFS coordination under real browser quota pressure.
