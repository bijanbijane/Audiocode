# Engine 2 — HAMTA (همتا): Word-Level Alignment & Audio/Text Synchronization Architecture

- **Official Engine Name:** `HAMTA` / `همتا`
- **Role:** Word-Level Alignment and Audio/Text Synchronization (Engine 2)
- **Canonical Implementation:** `src/hamta/HamtaAlignmentEngine.ts` (browser-safe, isomorphic TypeScript)
- **Backward-Compatible Facade:** `src/shahab/ShahabAlignmentEngine.ts` (`ShahabAlignmentEngine`)
- **UI Diagnostics & Controls:** `src/components/shahab/AlignmentDiagnosticsPanel.tsx`, `src/components/TranscriptPanel.tsx`, `src/App.tsx`

---

## 1. Mandatory Two-Engine Pipeline Architecture

```text
Audio -> SHAHAB (Engine 1: ASR) -> Transcript -> HAMTA (Engine 2: Alignment) -> Word-level timestamps
```

AudioCode strictly separates speech recognition from temporal alignment:

1. **Engine 1 — SHAHAB (شهاب):** Automatic Speech Recognition (ASR). Processes audio, recognizes spoken content, generates verbatim/normalized transcript text, and provides acoustic/emission metadata.
2. **Engine 2 — HAMTA (همتا):** Word-Level Alignment and Audio/Text Synchronization. Aligns words from SHAHAB transcripts—as well as user-corrected or independently supplied scripts—against audio positions, calculates word start/end sample & flick intervals, and evaluates alignment confidence and uncertainty.

HAMTA **never** replaces SHAHAB, **never** decodes speech into new words, and **never** mutates user-supplied transcript text.

---

## 2. Supported Transcript Origins & Layers

HAMTA processes transcripts regardless of source:

| `transcriptOrigin` | `transcriptLayer` values | Source |
| :--- | :--- | :--- |
| `SHAHAB_ASR` | `RAW_ACOUSTIC`, `CONTEXT_ASSISTED`, `VERBATIM`, `NORMALIZED` | Direct ASR output from SHAHAB |
| `USER_CORRECTED` | `USER_EDITED`, `USER_CORRECTED`, `AUTHORIZED_FINAL` | Human-corrected SHAHAB transcript |
| `INDEPENDENT_SCRIPT` | `INDEPENDENT_SCRIPT` | Standalone reference script supplied by user |

---

## 3. Persian Normalization & Reversible Tokenization

`preparePersianTextForAlignment()` preserves exact character offsets (`originalCharStart..originalCharEnd`) and classifies every token without mutating `originalText`:

- **`PERSIAN_COMPOUND_ZWNJ`:** Preserves half-space (`\u200c`) compounds (e.g., `می‌خواهم`, `کتاب‌هایم`).
- **Orthographic unification:** Reversibly maps Arabic Yeh (`ي` `\u064A`), Alef Maksura (`ى` `\u0649`), Arabic Kaf (`ك` `\u0643`), and Hamza-Alef (`أ`/`إ`) to canonical Persian forms (`ی`, `ک`, `ا`), stripping diacritics/Tatweel/bidi controls only for acoustic vocabulary lookup.
- **`NON_ACOUSTIC_PUNCTUATION`:** Detaches punctuation (`،`, `؟`, `؛`, `!`, `.`, `«»`) into non-acoustic metadata attached to preceding words so zero fake durations are created for punctuation.
- **`NUMERIC_LITERAL`:** Flags unexpanded digits (`۲`, `۱۴۰۵`, `2.0`) as `AMBIGUOUS` when spoken-form expansion is missing.
- **`MIXED_SCRIPT` / `LATIN_WORD`:** Handles Persian/English code-switched words cleanly.

---

## 4. Alignment Backends & Confidence / Epistemic Honesty

| Backend Mode | Granularity | Condition & Behavior |
| :--- | :--- | :--- |
| `CTC_VITERBI_LOGPROBS` | `WORD_LEVEL` | Runs log-domain CTC Viterbi (`PersianCtcForcedAligner`). Unaligned/OOV/incomplete-trellis words receive `UNALIGNED` or `PARTIALLY_ALIGNED` with `acousticRange: null` or `confidence: 0` (never fabricated `0.5` confidence or uniform splits). |
| `TRANSDUCER_TOKEN_EMISSION_LATTICE` | `TOKEN_LEVEL` | Maps RNN-T BPE emission frames (e.g. SHAHAB Zipformer 40ms frames) with ZWNJ-tolerant bounded lookahead recovery (up to 6 emissions) to handle user-edited scripts without cascading synchronization loss. Marked `LOW_OR_DEGRADED` due to decoder lookahead delay. |
| `ACOUSTIC_VAD_ANCHORED_SEGMENT` | `SEGMENT_LEVEL` | Deterministic 20ms RMS speech-activity detector anchors real speech spans and leaves word intervals `TIMING_UNAVAILABLE` (`words` never fabricate uniform character-length splits). |
| `TIMING_UNAVAILABLE_NO_ACOUSTIC_EVIDENCE` | `TIMING_UNAVAILABLE` | Emits `TRANSCRIPT_MISMATCH_SUSPECTED` when audio is empty/silent or acoustic speech regions are absent. |

### Confidence Summary Tiers (`confidenceSummary.confidenceTier`)
- `HIGH_ACOUSTIC`: CTC Viterbi reached terminal state with mean score `>= 0.70` and zero uncertain words.
- `MODERATE_ACOUSTIC`: Partial or moderate acoustic score (`0.35..0.70`) or minor OOV/numeric ambiguities.
- `LOW_OR_DEGRADED`: Low CTC acoustic score (`< 0.35`), incomplete CTC trellis (`terminalReached === false`), or Transducer emission latency.
- `SEGMENT_ONLY_UNVERIFIED`: VAD segment anchoring without acoustic word-level evidence.
- `UNAVAILABLE`: Silent/empty/mismatched input.

---

## 5. Two-Stage Whisper + CTC Safety Guarantees

In `src/ai-engine/asr/WhisperPlusCtcTwoStageAligner.ts` and `src/ai-engine/PersianCtcForcedAligner.ts`:
- Parent tokens correlate with Viterbi sub-word outputs via `wordId` map lookup (eliminating positional index shift bugs when `verbalizedWordsForViterbi` filters empty words).
- Missing/unaligned parent tokens emit `alignmentPrecision: 'missing'` and `timingValid: false` at monotonic cursor boundaries instead of fabricating segment-wide `{ start: seg.startSec, end: seg.endSec }` ranges or copying segment confidence.
