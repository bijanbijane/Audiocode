# HAMTA Precision — Accuracy & Qualification Report

**Date:** 2026-12-11  
**Branch:** `cursor/hamta-precision-e70d`  
**Commit:** `ffafed4203f9ba217497535098a9d9d1b7107db4`  
**Overall status:** **PARTIALLY VERIFIED**  
**Human-gold 99% (±50 / ±20 / ±10 ms):** **BLOCKED** — `NOT_MEASURED_NO_GOLD_CORPUS_ON_DISK`

---

## 1. Controlled synthetic (honest label: `SYNTHETIC_CONTROLLED`)

Command: `npx tsx scripts/eval-hamta-alignment.ts`

### CTC Viterbi fixture

| Metric | Value |
| :--- | :--- |
| Evaluation source | `SYNTHETIC_CONTROLLED_CTC_FIXTURE` |
| Dataset | `controlled-persian-ctc-synthetic-fixture` |
| Evaluated / aligned words | 10 / 9 (coverage 0.9; 1 numeric-ambiguous) |
| Onset / offset / boundary MAE | 0 ms |
| Boundary median / P90 / P95 | 0 / 0 / 0 ms |
| F1 @ ±10 ms | **1.0** (18/18 boundaries) |
| F1 @ ±20 ms | **1.0** |
| F1 @ ±50 ms | **1.0** |
| Latency | ~13 ms |

These numbers prove harness + CTC decode consistency on a **synthetic** controlled fixture. They are **not** human-gold accuracy and must not be cited as 99% production qualification.

### Segment-only / VAD honesty path

| Metric | Value |
| :--- | :--- |
| Word-level hyp boundaries | 0 (no fabrication) |
| Word F1 @ ±10/20/50 ms | 0 (expected) |
| Failure categories | `SEGMENT_ONLY_NO_CTC`, `NUMERIC_AMBIGUOUS` |
| Latency | ~19 ms |

---

## 2. Human-gold TextGrid path

| Item | Status |
| :--- | :--- |
| CLI flags (`--textgrid` / `--ctc-json`) | Wired in eval harness |
| Corpus on disk | None |
| Honest status | `NOT_MEASURED_NO_GOLD_CORPUS_ON_DISK` |
| 99% claim | **BLOCKED** |

---

## 3. Cutting / sync regression (after remediation)

| Case | Result |
| :--- | :--- |
| Segment-only cut refused | Pass |
| CTC middle-word cut + neighbor PCM/timeline preservation | Pass |
| Adjacent words without silence | Pass |
| First / last word delete (48 kHz) | Pass |
| Consecutive deletes with projection | Pass |
| Unsupported sample rate rejection | Pass |
| Missing token / invalid range rejection | Pass |
| 44.1 kHz mono READY cut | Pass |
| Long (40-token) mid-file projection | Pass |
| History-style undo/redo range restore | Pass |
| WordDeletionService undo/redo | Pass |
| CTC↔PCM duration mismatch warning | Pass |
| Duration elongated/rapid tags | Pass |
| Independent pause classification | Pass |
| ±10 ms in `BENCHMARK_TOLERANCES_MS` | Pass |

---

## 4. Before → after (engineering defects)

| Defect | Before | After |
| :--- | :--- | :--- |
| Word delete | Raw flicks; no refiner; `afterTokens` pre-cut | `planPrecisionWordCut` + refine + `projectTokensAfterCut` |
| Studio timing range | Prefer `acousticRange` | Prefer `sourceRange` when present |
| CTC length vs PCM | Silent | `validateCtcEvidenceDurationConsistency` |
| Duration / pause | Incomplete gates | `classifyAlignedWordDuration` + `analyzeIndependentPauses` |
| Tolerance ladder | Started at 20 ms | Includes **10 ms** |

---

## 5. Remaining limitations

- No bundled Persian CTC ONNX weights → production word-level path still needs a checkpoint.
- No human TextGrid gold → cannot claim ±10/20/50 ms 99% on real speech.
- AdaptiveBoundaryResolver remains available but is not a second production cut path; neighbor protection is via `EditBoundaryRefiner` margins inside the planner.

**Qualification verdict:** PARTIALLY VERIFIED (controlled + regression). Human-gold 99% remains BLOCKED.
