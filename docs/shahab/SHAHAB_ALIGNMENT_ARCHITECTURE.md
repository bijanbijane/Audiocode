# Engine 2 — HAMTA (همتا) Alignment Architecture (SHAHAB-025 Compatible)

- **Pipeline:** `Audio -> SHAHAB (Engine 1: ASR) -> Transcript -> HAMTA (Engine 2: Alignment) -> Word-level timestamps`
- **Contract Version:** `2.0.0` (SHAHAB-025 `1.0.0` facade compatible)
- **Canonical Service Module (Isomorphic):** `src/hamta/HamtaAlignmentEngine.ts` (`HamtaAlignmentEngine`)
- **Compatible Facade Module:** `src/shahab/ShahabAlignmentEngine.ts` (`ShahabAlignmentEngine`)
- **Capability Status:** `ALIGNMENT_PARTIALLY_SUPPORTED` (honest segment anchoring when no Persian CTC weights exist on disk; `WORD_LEVEL` when `CTC_VITERBI_LOGPROBS` evidence is supplied)
- **Separation of Concerns:** HAMTA (`همتا`) is strictly decoupled from SHAHAB ASR recognition, Diarization (`SHAHAB-026`), and Subtitles (`SHAHAB-027`). It accepts SHAHAB transcripts as well as user-corrected or independent scripts, never mutates supplied transcript text, and never fabricates proportional word timestamps.
- **Supported Backends:** `CTC_VITERBI_LOGPROBS`, `TRANSDUCER_TOKEN_EMISSION_LATTICE`, `ACOUSTIC_VAD_ANCHORED_SEGMENT`, `TIMING_UNAVAILABLE_NO_ACOUSTIC_EVIDENCE`.
- **Full Documentation:** See `docs/HAMTA_ARCHITECTURE.md`.
