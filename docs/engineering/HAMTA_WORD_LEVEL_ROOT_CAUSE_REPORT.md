# HAMTA Word-Level Alignment — Root-Cause & Implementation Report

**Date:** 2026-12-11  
**Branch:** `cursor/hamta-precision-e70d`  
**Status:** **CTC HAND-OFF + REAL FC VALIDATION COMPLETE** (Staging merge/deploy awaits explicit approval)

---

## 1. Root cause (evidence)

| Layer | Finding |
| :--- | :--- |
| Product honesty banner | `buildHamtaSessionStatusNotice` → `WORD_ALIGNMENT_CAPABILITY.onboardingMessageFa` when HAMTA returns `SEGMENT_LEVEL` (`src/studio/hamtaSessionHonesty.ts`) |
| Product flag | `WORD_ALIGNMENT_CAPABILITY.supportsWordTimestamps = false` — no bundled dedicated aligner weights (`src/product/WordAlignmentCapability.ts`) |
| Session capability | `resolveSessionWordTimingCapability` reports engine-specific eligibility without flipping the product flag (`src/product/SessionWordTimingCapability.ts`) |
| Earliest production loss | `handleRunPersianAsr` discarded `outcome.ctcEvidence` from Browser FastConformer; primary Hamta only consulted user-loaded CTC ONNX/JSON |
| Working path already present | `runStudioLocalAsrAndAlign` already hands ASR CTC into HAMTA — **unused by App primary CTA until `92386b0`** |

**One-liner:** Without manual CTC upload, Studio never fed ASR CTC frames into primary HAMTA, so VAD → `SEGMENT_LEVEL` honesty fired even when FastConformer had already produced frame×vocab evidence.

---

## 2. Fix implemented

1. Retain `outcome.ctcEvidence` in `lastAsrCtcEvidenceRef` after local ASR (`92386b0`).
2. Primary + forced-align Hamta resolution order: user JSON → user ONNX → **ASR handoff**.
3. Honesty copy names FastConformer single-window handoff (not “upload only”).
4. Product flag stays `supportsWordTimestamps: false`.
5. Engine-specific session capability (`SessionWordTimingCapability`) — never advertises product support.
6. Real Shenava FastConformer WASM inference → `ASR_FRAME_LOGPROBS` → HAMTA `WORD_LEVEL` with sample/flick bounds (gated test).

---

## 3. CTC contract (unchanged honesty)

`CtcLogProbEvidence`: `logProbsPerFrame`, `frameStrideSec`, `blankId`, `charToVocabId`, model ids.  
Handoff only when provenance is `ASR_FRAME_LOGPROBS` (or user-loaded CTC) and Browser FastConformer is **single window**. Multi-window stitch / Native Sherpa `ysLogProbs` / Zipformer remain **not** frame CTC — fail closed to segment-level.

---

## 4. Validation (this slice)

| Check | Result |
| :--- | :--- |
| Real Shenava FC ONNX → CTC → HAMTA WORD_LEVEL + sample bounds + Studio delete/undo | **PASSED** (`src/hamta/ShenavaFastConformerBrowserCtcHandoff.real.test.ts`) |
| Fallback: multi-window / Sherpa / missing / invalid CTC | **PASSED** (`src/hamta/CtcHandoffFallbackPaths.test.ts`) |
| Session capability vs product flag | **PASSED** (`SessionWordTimingCapability.test.ts`, studio integration) |
| Human-gold ±10/20/50 ms 99% | **BLOCKED** — no independent Persian gold corpus |
| Production Cloudflare deploy | **NOT DONE** — approval gate required |
| Merge to `main` / Staging deploy | **WAIT** — exact plan prepared; needs explicit approval |

---

## 5. Remaining blockers

- Dedicated redistributable Persian CTC aligner weights still absent → product advertisement stays false.
- Multi-window Browser ASR still cannot auto-handoff CTC.
- Human-gold accuracy claim remains **BLOCKED**.

---

## 6. Release gate

**STOP before `main` Production Cloudflare deploy.**  
Staging merge/deploy requires explicit user approval with the plan below (source commit, main HEAD, Staging resources, rollback).
