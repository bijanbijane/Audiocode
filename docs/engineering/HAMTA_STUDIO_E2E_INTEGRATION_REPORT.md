# HAMTA Studio End-to-End Integration Report

**Date:** 2026-12-11  
**Branch:** `cursor/hamta-precision-e70d`  
**Base tip at start of this work:** `ad2fc87` (`origin/main`)  
**Status:** **PARTIALLY COMPLETED**

---

## 1. Root cause of missing visible improvement

| Factor | Evidence |
| :--- | :--- |
| Engine/planner fixes were mostly internal | `PrecisionWordCutPlanner`, duration/pause analysis, synthetic CTC F1 |
| Primary Studio HAMTA path did not always consume loaded CTC | `applyHamtaToAsrTokens` wrapper omitted `ctcEvidence` (forced-align drawer did) |
| UI under-surfaced timing | Word tooltip showed start only; `isStretchedVowel` unused; engine pauses not in Studio |
| Word click sought onset only | Interval play required separate “Play Range” |
| Ripple/Room-Tone used raw flicks | Bypassed precision planner |
| No CTC weights in product | `WORD_ALIGNMENT_CAPABILITY.supportsWordTimestamps = false` → normal runs stay SEGMENT_LEVEL |

Earliest broken product links: (1) missing CTC handoff on primary path, (2) UI/interaction not exposing fields that already existed on tokens.

---

## 2. Files changed (this slice)

- [`src/App.tsx`](../../src/App.tsx) — CTC on primary HAMTA path; acoustic pauses state; honesty notices; precision multi-word cut
- [`src/components/TranscriptPanel.tsx`](../../src/components/TranscriptPanel.tsx) — end/duration/confidence tooltips; elongated cue; click→play interval; honesty banner
- [`src/components/WaveformCanvas.tsx`](../../src/components/WaveformCanvas.tsx) — acoustic pause overlays
- [`src/hamta/HamtaStudioAdapter.ts`](../../src/hamta/HamtaStudioAdapter.ts) — `acousticDurationClass` mapping
- [`src/contracts/v1_2.ts`](../../src/contracts/v1_2.ts) — `acousticDurationClass` field
- [`src/engine/word-deletion/PrecisionWordCutPlanner.ts`](../../src/engine/word-deletion/PrecisionWordCutPlanner.ts) — `planPrecisionMultiWordCut`
- [`src/studio/hamtaAcousticPauses.ts`](../../src/studio/hamtaAcousticPauses.ts) — VAD→Studio pause markers
- [`src/studio/hamtaSessionHonesty.ts`](../../src/studio/hamtaSessionHonesty.ts) — session-honest copy
- [`src/studio/hamtaStudioIntegration.test.ts`](../../src/studio/hamtaStudioIntegration.test.ts) — integration coverage

---

## 3. UI behavior added/corrected

| Behavior | Result |
| :--- | :--- |
| Per-word start/end/duration + confidence/unavailable in tooltip | Done |
| Elongated acoustic cue (`data-duration-class`, double underline) | Done |
| Word select plays acoustic interval when `timingValid` | Done |
| Session honesty banner after HAMTA | Done |
| Independent acoustic pauses on waveform + banner count | Done |
| Ripple/Room-Tone refuse unsafe timing / use refined ranges | Done |
| Primary path uses loaded CTC ONNX/JSON evidence | Done |

---

## 4. Validation matrix

| Check | Classification | Notes |
| :--- | :--- | :--- |
| Word boundaries from real HAMTA WORD_LEVEL result → Studio tokens | **PASSED** | Integration test |
| Adapter duration class → UI fields | **PASSED** | Integration + typecheck |
| Select word → interval play wiring | **PASSED** (unit/integration path) | Click calls `onPlaySelectionRange`; browser transport E2E **UNAVAILABLE** this run |
| Delete preserves neighbors | **PASSED** | Existing planner tests |
| Multi-word precision cut refuse segment-only | **PASSED** | Integration test |
| Undo/redo | **PASSED** | Prior WordDeletion tests still green |
| Acoustic pauses from VAD | **PASSED** | `deriveStudioAcousticPauses` test |
| 44.1 kHz / long sequence / invalid | **PASSED** | Prior PrecisionWordCutPlanner tests |
| Capability flag not falsely flipped | **PASSED** | Still `supportsWordTimestamps: false` |
| Playwright Studio click→play→delete | **UNAVAILABLE** | Not executed in this cloud run (no headed Studio fixture CTC session) |
| Human-gold ±10/20/50 ms 99% | **BLOCKED** | No annotated Persian gold corpus |
| Synthetic CTC F1 as product accuracy | **SKIPPED** as claim | Must not be cited as 99% |

---

## 5. Remaining limitations

- Without redistributable Persian CTC weights, everyday ASR→HAMTA remains **segment-level**; honesty banner explains this.
- Word-level UX is fully wired when verified CTC evidence is loaded (ONNX/JSON) or WORD_LEVEL results arrive.
- Browser play/seek E2E against a live Studio session was not run here.
- Human-gold 99% remains **BLOCKED**.

## 6. Deploy

**No Production deploy** (mandate). Staging not required for this Studio-integration slice.

---

**Final status: PARTIALLY COMPLETED** — product-visible Studio wiring implemented and integration-tested; live browser E2E and human-gold accuracy remain unavailable/blocked.
