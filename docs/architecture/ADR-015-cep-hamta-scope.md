# ADR-015 — CEP scope without HAMTA forced alignment

- **Status:** Accepted (Path B — explicit product-scope limitation)
- **Date:** 2026-03-11
- **Scope:** Adobe Audition CEP panel + Native Companion vs Web Studio HAMTA
- **Related:** AC-15-002, ADR-001 (CEP transcript DTO), Stage 03 product priority, Stage 12 AC-12-005

## Context

Web Studio composes ASR → HAMTA (همتا) forced alignment → timeline tokens with acoustic word timing when evidence is available. The primary Adobe Audition CEP workflow submits Companion ASR jobs, maps `LocalNeuralTranscriptionResult` to `CepTranscriptDto`, copies native segment/word timestamps into panel state, and exports transcripts. No HAMTA engine, adapter, alignment request, or HAMTA result is part of that CEP path.

Treating CEP and Web Studio as feature-parity surfaces would overclaim alignment capability for Audition users.

## Decision

1. **CEP does not consume HAMTA.** The Audition CEP panel remains Companion-ASR + native timestamp granularity only.
2. **No parity claim.** Marketing, capability matrices, and UI copy must not imply that CEP provides the same forced-alignment / word-level acoustic timing guarantees as Web Studio HAMTA.
3. **Web Studio remains the HAMTA surface.** Forced alignment, CTC/transducer evidence handoff, and alignment provenance live in the Web Studio composition graph.
4. **If CEP later requires HAMTA,** that is a new ADR + vertical-slice acceptance (Companion ASR → HAMTA → CEP markers/export with provenance). Until then, Path B stands.

## Consequences

**Benefits**
- Honest capability boundary between Product A (Audition CEP) and Product B (Web Studio).
- Prevents false precision expectations for Audition exports that only carry native ASR timing.

**Costs / limits**
- Audition users do not receive HAMTA word-level forced alignment.
- CEP export eligibility remains bounded by Companion ASR `timestampGranularity` (WORD / SEGMENT / RECORDING / UNAVAILABLE).

## Documentation updates required by this ADR

- Capability / host matrices must state CEP: HAMTA = out of scope.
- CEP UI notices must not claim “parity with Studio alignment” or “HAMTA complete”.
- Release gates must not treat CEP-only green results as HAMTA acceptance.
