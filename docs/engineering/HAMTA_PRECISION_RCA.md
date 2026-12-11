# HAMTA Precision — Root Cause Analysis Matrix

**Date:** 2026-12-11  
**Repo:** `bijanbijane/Audiocode`  
**Branch:** `cursor/hamta-precision-e70d`  
**Baseline commit:** `c099cbc`  
**Method:** Existing unit suites + `npx tsx scripts/eval-hamta-alignment.ts` + static read of cut/sync paths

---

## Environment baseline

| Component | Version |
| :--- | :--- |
| Node | `v22.24.0` |
| npm | `10.9.9` |
| `onnxruntime-web` | `1.31.1` |
| TypeScript / Vitest / tsx | per `package-lock.json` at clone |

---

## Failure / defect matrix

| ID | Symptom | Earliest incorrect transform | Downstream noise | Severity | Fix |
| :--- | :--- | :--- | :--- | :--- | :--- |
| F1 | Word delete can clip neighbors / leave gap artifacts | `App.handleDeleteWord` / `handleDeleteSelectedWords` used raw `token.startFlicks`/`endFlicks` without `EditBoundaryRefiner` | Waveform looks “close” but PCM cut ≠ intended phoneme margins | High | `planPrecisionWordCut` → refine → `applySyncSafeCut` |
| F2 | After delete, transcript/seek highlights drift | History recorded `afterTokens: tokens` (pre-cut); no `projectTokensAfterCut` | Studio sync blamed wrongly | High | Project tokens; store projected list in history |
| F3 | Edit indexes wrong buffer after resample | `HamtaStudioAdapter` preferred `acousticRange` over `sourceRange` | Apparent Fs/sample mismatch | High | Prefer `sourceRange` when present |
| F4 | Silent CTC/PCM length mismatch | No duration consistency check before decode | Spurious word timings | Medium | `validateCtcEvidenceDurationConsistency` + warnings |
| F5 | Pause/duration not available as edit gates | Incomplete independent pause + duration classification | Heuristic confidence invention risk | Medium | `classifyAlignedWordDuration` + `analyzeIndependentPauses` |
| F6 | ±10 ms not in harness ladder | Harness stopped at 20 ms | Cannot report 10 ms controlled share | Low | `BENCHMARK_TOLERANCES_MS` includes `10` |
| F7 | Human-gold 99% unknown | No TextGrid / CTC gold on disk | Eval correctly returns `NOT_MEASURED_NO_GOLD_CORPUS_ON_DISK` | Blocker for claim | Leave wired; status **BLOCKED** |

---

## What was *not* the primary defect

- SEGMENT_LEVEL honesty path already refused fabricated word splits (preserve).
- Flick timebase (`705_600_000` / s) and half-open sample intervals were largely correct once the *correct* range and Fs were chosen.
- AdaptiveBoundaryResolver existed but was unused; neighbor protection is covered by refined margins in the cut planner rather than a second parallel resolver rewrite.

---

## Baseline eval snapshot (pre-fix, controlled)

Command: `npx tsx scripts/eval-hamta-alignment.ts`

| Mode | Result |
| :--- | :--- |
| CTC synthetic | Word F1 ≈ 1.0 within ±20 / ±50 ms (fixture) |
| VAD / segment-only | Word F1 = 0 (expected: no word fabrication) |
| Human-gold TextGrid | `NOT_MEASURED_NO_GOLD_CORPUS_ON_DISK` |

---

## Decision rule used

Always fix the **earliest** incorrect transform. Do not paper over sync with UI-only patches when the PCM cut or token projection is wrong.
