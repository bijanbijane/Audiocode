# Research brief — AVAPARDAZ (AC-03-010)

**Status:** `UNVALIDATED`  
**This is not interview data.** No persona quotes were invented.

## Jobs to be done (inferred from code and the Audition-first roadmap)

1. A Persian-language editor wants word-or-segment timed transcript next to a local audio timeline without sending audio to a cloud ASR service (`Local-Only` policy, Cloud ASR disabled).
2. An Audition user wants the same local Companion path inside the host (`packages/audition-cep-plugin`, Companion IPC) — host proof is still `NOT_TESTED_ON_PHYSICAL_HOST`.
3. An annotator wants an independent reviewer before any alignment sample becomes Gold (`HamtaBenchmarkSuite.approveGoldAnnotation`).

## Linked implementation

- Studio ASR: `src/workflow/UnifiedLocalAsrWorkflowService.ts`
- Alignment: `src/hamta/HamtaAlignmentEngine.ts`
- Editor shell: `src/App.tsx` with lab surfaces behind `?mode=lab`
- Feature targets: `src/product/FeatureReleaseTargetRegistry.ts`

Validate these jobs with real users before treating them as requirements evidence.
