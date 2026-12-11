# HAMTA Word-Level Alignment — Root-Cause & Implementation Report

**Date:** 2026-12-11  
**Branch:** `cursor/hamta-precision-e70d`  
**Status:** **PARTIALLY COMPLETED**

---

## 1. Root cause (evidence)

| Layer | Finding |
| :--- | :--- |
| Product honesty banner | `buildHamtaSessionStatusNotice` → `WORD_ALIGNMENT_CAPABILITY.onboardingMessageFa` when HAMTA returns `SEGMENT_LEVEL` (`src/studio/hamtaSessionHonesty.ts`) |
| Product flag | `WORD_ALIGNMENT_CAPABILITY.supportsWordTimestamps = false` — no bundled dedicated aligner weights (`src/product/WordAlignmentCapability.ts`) |
| Earliest production loss | `handleRunPersianAsr` discarded `outcome.ctcEvidence` from Browser FastConformer; primary Hamta only consulted user-loaded CTC ONNX/JSON |
| Working path already present | `runStudioLocalAsrAndAlign` already hands ASR CTC into HAMTA — **unused by App primary CTA** |

**One-liner:** Without manual CTC upload, Studio never fed ASR CTC frames into primary HAMTA, so VAD → `SEGMENT_LEVEL` honesty fired even when FastConformer had already produced frame×vocab evidence.

---

## 2. Fix implemented this slice

1. Retain `outcome.ctcEvidence` in `lastAsrCtcEvidenceRef` after local ASR.
2. Primary + forced-align Hamta resolution order: user JSON → user ONNX → **ASR handoff**.
3. Honesty copy no longer implies “upload CTC” as the only path; names FastConformer single-window handoff.
4. Product flag stays `supportsWordTimestamps: false` (no false production claim).

---

## 3. CTC contract (unchanged)

`CtcLogProbEvidence`: `logProbsPerFrame`, `frameStrideSec`, `blankId`, `charToVocabId`, model ids.  
Handoff only when `pathClass.mayAutoHandoffToHamta` and Browser FastConformer **single window** (`lastTotalChunks === 1`). Multi-window stitch / Native Sherpa `ysLogProbs` / Zipformer remain **not** frame CTC.

---

## 4. Validation

| Check | Result |
| :--- | :--- |
| Studio integration + honesty tests | **PASSED** (`npx tsx --test src/studio/hamtaStudioIntegration.test.ts`) |
| Human-gold ±10/20/50 ms 99% | **BLOCKED** — no independent Persian gold corpus |
| Live FastConformer WORD_LEVEL in headed Studio | **UNAVAILABLE** this run (model install / browser session not exercised end-to-end here) |
| Production Cloudflare deploy | **NOT DONE** — approval gate required |

---

## 5. Remaining blockers

- Dedicated redistributable Persian CTC aligner weights still absent → product advertisement stays false.
- Multi-window Browser ASR still cannot auto-handoff CTC.
- Human-gold accuracy claim remains **BLOCKED**.

---

## 6. Release gate (Phase 9)

**STOP before `main` Production Cloudflare deploy.**  
Staging may track `main` after merge with explicit approval; Production requires a separate explicit user approval naming account/resource.
