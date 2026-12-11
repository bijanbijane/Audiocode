# HAMTA Precision Engineering Roadmap

**Document ID:** `HAMTA-PRECISION-ROADMAP-2026-12-11`  
**Branch:** `cursor/hamta-precision-e70d`  
**Base:** `bijanbijane/Audiocode` `main` @ `c099cbc`  
**Tip:** `6473568bad87128e1b42388a15aa6a5f2cb44143`  
**Status:** PARTIALLY VERIFIED (controlled + regression) — human-gold 99% **BLOCKED** (no annotated corpus)

---

## 1. Principle

Do **not** replace HAMTA. Repair the earliest incorrect transform inside the existing Engine-2 stack:

| Layer | Canonical owner |
| :--- | :--- |
| Forced alignment | `src/hamta/HamtaAlignmentEngine.ts` |
| CTC evidence | `src/hamta/HamtaCtcEvidenceProvider.ts` |
| Studio token bridge | `src/hamta/HamtaStudioAdapter.ts` |
| Eval / FA-Bench | `src/hamta/HamtaEvaluationHarness.ts`, `scripts/eval-hamta-alignment.ts` |
| Boundary refine | `src/ai-engine/edit-decision/EditBoundaryRefiner.ts` |
| Precision cut plan | `src/engine/word-deletion/PrecisionWordCutPlanner.ts` |
| Timeline ripple | `src/engine/timeline.ts` (`applySyncSafeCut`, `projectTokensAfterCut`) |

---

## 2. Root-cause priorities (ordered)

1. **Word-delete bypassed refinement + token projection** (`App.tsx`) — cut used raw token flicks; `afterTokens` stayed pre-cut → neighbor risk + seek/highlight drift.
2. **Studio tokens preferred `acousticRange` over `sourceRange`** — resampling lineage could index the wrong buffer Fs during edits.
3. **No CTC↔PCM duration consistency gate** — frame posteriors could be applied to a mismatched-length buffer without an explicit warning.
4. **Pause/duration analysis incomplete for editing gates** — elongated/rapid tagging and independent pause classes were missing as first-class acoustic signals.
5. **Human-gold MAE unavailable** — `NOT_MEASURED_NO_GOLD_CORPUS_ON_DISK`; 99% acceptance cannot be claimed.

---

## 3. Acceptance metrics

| Metric | Tolerance ladder | Data source |
| :--- | :--- | :--- |
| Start / end boundary F1 | ±10 / ±20 / ±50 / ±100 / ±150 ms | Controlled CTC fixture now; TextGrid when available |
| Onset/offset MAE, median, P95 | report all | `evaluateHamtaComprehensive` |
| Word-cut neighbor preservation | 0 neighbor damage | `PrecisionWordCutPlanner.test.ts` + PCM/timeline asserts |
| Segment-only honesty | no fabricated word splits | existing Studio/Harness tests |

**99% human-gold target:** `BLOCKED` until an independently annotated Persian TextGrid corpus is supplied. Controlled synthetic results must never be relabeled as human-gold.

---

## 4. Phase checklist

| Phase | Outcome |
| :--- | :--- |
| 0 Baseline | Clone Audiocode, branch, Node 22 / ORT 1.31.1 recorded |
| 1 RCA | Failure matrix documented (`HAMTA_PRECISION_RCA.md`) |
| 2 Roadmap | This document |
| 3–5 Repair | Cut planner wired; sourceRange preferred; CTC duration + duration/pause analysis |
| 6 Perf | Measure-only unless a bottleneck is proven (see performance report) |
| 7 Regression | Expanded cut + duration tests; ±10 ms in harness |
| 8–9 Qualify | Accuracy + security notes; **PARTIALLY VERIFIED** |

---

## 5. Non-goals

- New parallel aligner / model rewrite
- CEP HAMTA (ADR-015)
- Production deploy
- Inventing annotated gold audio
