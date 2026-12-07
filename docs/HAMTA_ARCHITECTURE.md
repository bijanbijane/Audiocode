# Engine 2 — HAMTA (همتا): Word-Level Alignment & Audio/Text Synchronization Architecture

- **Official Engine Name:** `HAMTA` / `همتا`
- **Role:** Canonical Orchestrator & Contract Owner for Word-Level Alignment and Audio/Text Synchronization (Engine 2)
- **Core Modules:**
  - `src/hamta/HamtaAlignmentEngine.ts` (isomorphic pure TypeScript core engine)
  - `src/hamta/HamtaStudioAdapter.ts` (Studio token mapper preserving `SegmentAnchored` vs `ForcedAlignment` vs `ASR`)
  - `src/hamta/HamtaAdapters.ts` (canonical adapters unifying CTC, Whisper Cross-Attention DTW, Speaker Turn Boundary Aligner, and Persian Alignment Contract)
  - `src/hamta/HamtaCtcEvidenceProvider.ts` (standalone NeMo 80-bin Log-Mel frontend + `tokens.txt` parser + pluggable `onnxruntime-web` CTC session runner / JSON posterior loader, completely isolated from SHAHAB ASR workers)
  - `src/hamta/HamtaEvaluationHarness.ts` (FA-Bench Track A/B dual-track evaluator & 6-tier Praat TextGrid validator enforcing `PERSIAN_WORD_ALIGNMENT_GOLD` provenance)
- **Backward-Compatible Facade:** `src/shahab/ShahabAlignmentEngine.ts` (`ShahabAlignmentEngine`)
- **UI Diagnostics & Honest Export Gates:** `src/components/shahab/AlignmentDiagnosticsPanel.tsx`, `src/components/TranscriptPanel.tsx`, `src/components/RenderExportModal.tsx`, `src/App.tsx`

---

## 1. Mandatory Two-Engine Pipeline Architecture

```text
Audio -> SHAHAB (Engine 1: ASR) -> Transcript -> HAMTA (Engine 2: Alignment) -> Evidence-backed Alignment
```

AudioCode strictly isolates speech recognition from temporal alignment:

1. **Engine 1 — SHAHAB (شهاب):** Automatic Speech Recognition (ASR). Processes audio via local ONNX/companion runtime, recognizes speech, produces verbatim/normalized transcript text, and emits optional acoustic/BPE metadata. Zero coupling to HAMTA alignment logic.
2. **Engine 2 — HAMTA (همتا):** Word-Level Alignment and Audio/Text Synchronization. Aligns transcripts from `SHAHAB_ASR`, `USER_CORRECTED`, or `INDEPENDENT_SCRIPT` inputs against PCM samples or acoustic posteriors (`CTC_VITERBI_LOGPROBS`, `TRANSDUCER_TOKEN_EMISSION_LATTICE`, `ACOUSTIC_VAD_ANCHORED_SEGMENT`) without depending on SHAHAB ASR worker lifecycles or ONNX weights.

HAMTA **never** replaces SHAHAB, **never** decodes new transcript words, **never** overwrites user-edited transcript layers on alignment failure/mismatch, and **never** fabricates word-level timestamps by uniformly splitting segment durations.

---

## 2. Supported Transcript Origins & Layers

| `transcriptOrigin` | `transcriptLayer` values | Source |
| :--- | :--- | :--- |
| `SHAHAB_ASR` | `RAW_ACOUSTIC`, `CONTEXT_ASSISTED`, `VERBATIM`, `NORMALIZED` | Direct ASR output from SHAHAB |
| `USER_CORRECTED` | `USER_EDITED`, `USER_CORRECTED`, `AUTHORIZED_FINAL` | Human-corrected transcript |
| `INDEPENDENT_SCRIPT` | `INDEPENDENT_SCRIPT` | Standalone reference script supplied by user |

---

## 3. Persian Normalization & Reversible Tokenization

`preparePersianTextForAlignment()` preserves exact character offsets (`originalCharStart..originalCharEnd`, verified `reversibleVerified === true`) and classifies every token without mutating `originalText`:

- **`PERSIAN_COMPOUND_ZWNJ`:** Preserves half-space (`\u200c`) compounds (e.g., `می‌خواهم`, `کتاب‌هایم`).
- **Orthographic unification:** Reversibly maps Arabic Yeh (`ي` `\u064A`), Alef Maksura (`ى` `\u0649`), Arabic Kaf (`ك` `\u0643`), Teh Marbuta (`ة` `\u0629`), and Hamza-Alef (`أ`/`إ`) to canonical Persian forms (`ی`, `ک`, `ه`, `ا`), stripping diacritics/Tatweel/bidi controls for acoustic lookup only.
- **`NON_ACOUSTIC_PUNCTUATION`:** Detaches surrounding punctuation (`،`, `؟`, `؛`, `!`, `.`, `«»`) into non-acoustic metadata attached to preceding words.
- **Cohesive Numerals & Spoken Expansion:** Keeps decimals (`۲.۰`), dates (`۱۴۰۵/۰۹/۱۵`), times (`۱۲:۳۰`), thousand-separated currency numerals (`۵۰۰٬۰۰۰`), and percentages (`٪۲۰`, `20%`) cohesive rather than shattering on internal delimiters. Simple unsigned integers (e.g. `۱۴۰۵`, `۲`) expand to spoken Persian words via `PersianNumeralAndCurrencyNormalizer` for CTC forced alignment while preserving `originalSurface` verbatim; complex numeric/currency forms remain `AMBIGUOUS` (`TIMING_UNAVAILABLE`).
- **`MIXED_SCRIPT` / `LATIN_WORD`:** Handles Persian/English code-switched text cleanly.

---

## 4. Alignment Backends & Epistemic Honesty

| Backend Mode | Granularity | Condition & Behavior |
| :--- | :--- | :--- |
| `CTC_VITERBI_LOGPROBS` | `WORD_LEVEL` | Runs log-domain CTC Viterbi (`PersianCtcForcedAligner`) with configurable non-zero `blankTokenId`, per-frame positive raw-logit log-softmax normalization, `NaN`-safe scoring, and explicit partial-OOV `DEGRADED` / `PARTIALLY_ALIGNED` status. |
| `TRANSDUCER_TOKEN_EMISSION_LATTICE` | `TOKEN_LEVEL` | Maps RNN-T/DTW token emission frames with ZWNJ-tolerant bounded lookahead (tightened confirmation for short `<= 2` char function words and strict `NaN` frame rejection). Marked `LOW_OR_DEGRADED` due to decoder emission delay. |
| `ACOUSTIC_VAD_ANCHORED_SEGMENT` | `SEGMENT_LEVEL` | Deterministic 20ms RMS speech-activity detector with ordered DP region grouping across multi-sentence pauses. Leaves words `TIMING_UNAVAILABLE` (`alignmentSource: 'SegmentAnchored'`, `timingValid: false`, `confidenceAvailable: false`). |
| `TIMING_UNAVAILABLE_NO_ACOUSTIC_EVIDENCE` | `TIMING_UNAVAILABLE` | Emits `TRANSCRIPT_MISMATCH_SUSPECTED` when audio is empty/silent or acoustic speech regions are absent. |

### Studio UI & Export Safety Contracts

- Unaligned / segment-only tokens (`SegmentAnchored`, `Estimated`, `timingValid === false`) never display synthetic percentages (`89%`, `95%`) in UI tooltips and are visibly tagged (`data-timing-status="segment-only" | "unaligned"`).
- **Praat TextGrid (Words Tier):** Blocked (`PRAAT_TEXTGRID_REQUIRES_ACOUSTIC_WORD_ALIGNMENT`) unless genuine acoustic word-level tokens (`timingValid === true` and finite monotonic non-empty range) exist.
- **SRT / VTT Exports:** Rejects approximate/segment-only transcripts unless explicitly acknowledged by the user (`allowApproximateSubtitles: true`).

---

## 5. Cache Lifecycle, Resource Bounding & Concurrency Safety

- Cache keys incorporate `audioSha256`, `sampleRange`, `originalSampleRateHz`, `transcriptSha256`, `transcriptRevisionId`, `transcriptLayer`, `backendMode`, `evidenceDigest` (vocab + log-probs / emissions digest), `alignerId`, `alignerRevision`, normalization policy version, and contract version.
- Bounded LRU cache (`maxCacheEntries`, default `64`) and bounded job table pruning oldest terminal records (`maxJobRecords`, default `256`).
- Cooperative cancellation via `abortSignal?: AbortSignal` (`ALIGNMENT_CANCELLED_DURING_EXECUTION`), and `disposeAlignmentRequest()` releases heavy audio/evidence buffers while rejecting concurrent `RUNNING` disposal (`ALIGNMENT_DISPOSE_WHILE_RUNNING`).

---

## 6. Two-Stage Whisper, Cross-Attention DTW & Speaker Attribution Safeguards

- `WhisperPlusCtcTwoStageAligner`: Supports `WAVEFORM_INPUT_VALUES` and `MEL_AUDIO_SIGNAL` (`audio_signal` + `length`) tensor contracts, forwards `blankTokenId`, preserves unalignable tokens with `timingValid: false`, and enforces monotonic `globalCursorFlicks` across segments.
- `WhisperCrossAttentionDtwAligner`: Supports SentencePiece `\u2581` (`▁`) and whitespace word boundaries, and omits zero-frame tokens instead of fabricating minimum 20ms windows.
- `SpeakerTurnBoundaryWordAligner`: Refuses to 300ms-snap tokens with `timingValid === false` (assigns `UNKNOWN_SPEAKER` with `attributionConfidence: 0`) and supports `mergeShortInterruptionsUnderMs` smoothing.
- `DiarizationAlignmentEngine`: Without CTC `logProbsPerFrame`, marks words `UNALIGNED` by default (or `APPROXIMATE` / `confidence: null` only if `allowApproximateFallback: true`) without guessing speakers across missing timestamps.
