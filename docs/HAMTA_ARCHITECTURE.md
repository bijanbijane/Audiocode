# HAMTA (همتا) — Engine 2: Audio-to-Text Alignment Architecture

## 1. Architectural Separation
AudioCode strictly decouples its two speech engines:

```
Audio (PCM Float32)
  ├──> Engine 1: SHAHAB (src/shahab/*) — Automatic Speech Recognition (ASR)
  │       Output: Verbatim & edited transcript text + optional RNN-T emission lattice
  └──> Engine 2: HAMTA  (src/hamta/*)  — Audio-to-Text Forced Alignment
          Input:  Audio + Transcript + Optional CTC Frame Posteriors / Transducer Lattice
          Output: Canonical AlignmentResult (Words / Segments / Unmatched Regions / Invariants)
```

SHAHAB never owns forced-alignment timing truth; `ShahabAlignmentEngine` (`src/shahab/ShahabAlignmentEngine.ts`) delegates cleanly to `HamtaAlignmentEngine`.

## 2. Reconstructed Module Map
- **`src/hamta/HamtaAlignmentEngine.ts`** (Isomorphic: Browser & Node.js):
  - `preparePersianTextForAlignment`: 100% reversible character-span tokenization preserving ZWNJ (`\u200c`), Arabic Yeh/Kaf mapping strictly in derived forms, punctuation separation, and numeric literal ambiguity flagging (`AMBIGUOUS`).
  - `detectAcousticSpeechRegions`: Deterministic 20ms RMS + DFT spectral-flatness VAD.
  - `HamtaAlignmentEngine`: Log-domain CTC Viterbi alignment (via `PersianCtcForcedAligner`), RNN-T token-lattice alignment (`TOKEN_LEVEL`), honest segment-anchored VAD fallback (`SEGMENT_LEVEL` with zero fabricated word splits), mismatch/silence detection (`TRANSCRIPT_MISMATCH_SUSPECTED`), invariant verification (`validateAlignmentInvariants`), request lifecycle management, and revision-aware SHA-256 caching.
  - `evaluateAlignmentAgainstReference`: Separates word coverage from boundary accuracy (`onsetMaeMs`, `offsetMaeMs`, `boundaryMaeMs`, `median`, `P90`, `P95`, `overlapCount`, `outOfOrderCount`).
- **`src/hamta/HamtaCtcEvidenceProvider.ts`**:
  - Real 16 kHz resampling, NeMo-compatible 80-bin Slaney log-mel spectrogram extraction via radix-2 Cooley-Tukey FFT, chunked WASM inference via `onnxruntime-web`, and strict `.ctc.json` validation (`parseExternalCtcEvidenceJson`).
- **`src/hamta/HamtaStudioAdapter.ts`**:
  - Converts `AlignmentResult` to `PersianWordToken[]` (`buildStudioTokensFromHamtaResult`), merges SHAHAB ASR tokens with HAMTA word timing (`mergeShahabAsrTokensWithHamta`), and preserves timing across purely orthographic edits while invalidating lexical edits (`reconcileUserEditedTokensPreservingAcousticTiming`).
- **`src/hamta/HamtaAdapters.ts`**:
  - Bridges `ShahabAsrSegmentLike` inputs and `src/audio-timing/PersianAlignmentContract.ts`.
- **`src/hamta/HamtaEvaluationHarness.ts`** & **`scripts/eval-hamta-alignment.ts`**:
  - Praat TextGrid parser, strict gold annotation validator, FA-Bench tolerance Precision/Recall/F1 (`20ms`–`150ms`), failure classification, and strategy comparison.
- **`src/components/shahab/AlignmentDiagnosticsPanel.tsx`**:
  - Studio diagnostics panel displaying backend mode, granularity, word/segment coverage, invariant status, unaligned/ambiguous tokens, and mismatch notices without fabricating confidence calibration.

## 3. Honesty & Precision Guarantees
- Integer sample intervals `[startSample, endSample)` and exact Avapardaz flicks (`705,600,000` flicks/sec).
- Missing CTC checkpoints or gold corpora are always reported explicitly (`SEGMENT_LEVEL` fallback / `NOT_MEASURED_NO_GOLD_CORPUS_ON_DISK`).
- Model posteriors carry `rawScoreCalibrationState: 'UNCALIBRATED_RAW_MODEL_SCORE'`.
