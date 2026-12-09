# AC-02 Remediation Ledger (code closure)

**Branch:** `cursor/audit-handoff-workflow-hardening-f277`  
**Closure commit:** `5df50ecffcfd40ea95800d3d5642f54d13e7e6c9`  
**Base main:** synced with `origin/main` (incl. font lockfile)  
**Rule:** each finding is `CLOSED` or `CLOSED_WITH_LIMIT` with code + test evidence.

| ID | Status | Commit / evidence | Notes |
|---|---|---|---|
| AC-02-001 | CLOSED | `AuthoritativeAsrPathBoundary.ts` + owner registry + tests | Studio authoritative = `UnifiedLocalAsrWorkflowService`; parallel SHAHAB/Core/Platform non-authoritative |
| AC-02-002 | CLOSED | `runStudioLocalAsr.ts`, `applyHamtaToAsrTokens.ts`, `AppStateInventory.md`; App wires orchestration | UI state remains in App by inventory |
| AC-02-003 | CLOSED_WITH_LIMIT | `BrowserCtcHandoffCapability.ts` SINGLE_WINDOW_ONLY + tests | Multi-window stitch refused; no fabricated frames |
| AC-02-004 | CLOSED | AlignmentRequest/Result provider+model fields; logical origins `BROWSER_LOCAL_ASR`/`NATIVE_LOCAL_ASR`/`SHAHAB_ASR` | applyHamta + App provenance wiring |
| AC-02-005 | CLOSED_WITH_LIMIT | Hamta empty-PCM/window reader + `StudioAudioMaterializationPolicy` anti-OOM probe | UI playback may still cache PCM (declared) |
| AC-02-006 | CLOSED | `ExpressDomainRegistrar` + Sandbox middleware; server mounts SHAHAB/SMART_EDIT/HAMTA via registrar | Remaining inline routes transitional |
| AC-02-007 | CLOSED | `docs/architecture/api-route-ownership-inventory.md` + registrar ownership test + `audit-express-route-ownership.mjs` | Compatibility families marked non-authoritative |
| AC-02-008 | CLOSED_WITH_LIMIT | `JobDurabilityPolicy.ts` + PlatformDataPlane `long_form_async` 501 tests | In-memory → TERMINAL_FAILED_AFTER_RESTART |
| AC-02-009 | CLOSED | `StreamingModuleStatusRegistry.ts` | experimental/unconnected quarantined from Studio default |
| AC-02-010 | CLOSED | `HamtaCanonicalOwner.ts`; ShahabAlignmentEngine `@deprecated` facade | Canonical owner = HAMTA |
| AC-02-011 | CLOSED | `CanonicalTimebase.ts` façade + round-trip tests | Owner: `timebase.contract.ts` |
| AC-02-012 | CLOSED | `docs/audit/IndexedDB_Capability.md` + CAPABILITY matrix correction | IndexedDB present via projectLibraryStore |
| AC-02-013 | CLOSED | `HamtaAlignmentWorkerBoundary.ts` progress/cancel + macrotask port | Ready for Worker swap |
| AC-02-014 | CLOSED_WITH_LIMIT | `PackageBoundaryDecision.ts` | Only `backend` is npm workspace; CEP/audio-runtime path packages |
| AC-02-015 | CLOSED | `CloudAsrCapabilityHonesty.ts` + layoutUtils gate | `cloudAsrConfigured=false` never AVAILABLE |

## LIMIT declarations (honest)

1. **AC-02-003:** Browser FastConformer CTC→HAMTA auto-handoff is **single-window only** (`BROWSER_CTC_HANDOFF_POLICY`).
2. **AC-02-005:** Engine paths are bounded; **Studio UI playback** may cache session PCM (`uiPlaybackMayCacheFullPcm: true`).
3. **AC-02-008:** Jobs are **in-memory**; restart ⇒ terminal failure; `long_form_async` stays **501**.
4. **AC-02-014:** CEP / audio-runtime stay **non-workspace** path packages by decision.

## Verify commands

```bash
npx tsc --noEmit
npx tsx --test \
  src/asr-core/AuthoritativeAsrPathBoundary.test.ts \
  src/asr-core/BrowserCtcHandoffCapability.test.ts \
  src/studio/StudioAudioMaterializationPolicy.test.ts \
  src/studio/runStudioLocalAsr.test.ts \
  src/hamta/AsrToHamtaEvidenceHandoff.test.ts \
  src/hamta/HamtaCanonicalOwner.test.ts \
  src/hamta/HamtaAlignmentWorkerBoundary.test.ts \
  src/hamta/HamtaBenchmarkSuite.test.ts \
  src/platform/ExpressDomainRegistrar.test.ts \
  src/platform/PackageBoundaryDecision.test.ts \
  src/processing-engine/capabilities/JobDurabilityPolicy.test.ts \
  src/runtime/StreamingModuleStatusRegistry.test.ts \
  src/runtime/CloudAsrCapabilityHonesty.test.ts \
  src/contracts/CanonicalTimebase.test.ts
node scripts/verify-handoff-workflow-security.mjs && node scripts/verify-actions-pinned.mjs
```
