# Execution Task 01

## Implemented changes

- Corrected root package identity and metadata, declared the backend npm workspace, added an npm lockfile, synchronized the Bun lockfile, and fixed test-file exclusions in the unit-test command.
- Corrected CI build/status dependencies so failed prerequisites remain failures, and clarified typecheck reporting.
- Added the `packages/audio-runtime` public entry point and moved UI-facing imports to that boundary.
- Added pre-allocation memory admission and reservation cleanup for streaming PCM, peak-pyramid levels, native WAV decode, and Smart Edit retained audio/output paths. Added accounting and disposal regressions.
- Preserved source channel counts while providing explicit mono downmix semantics.
- Tightened RIFF/RF64 bounds and completeness checks; added matching WAVE_FORMAT_EXTENSIBLE support for PCM/Float32 subformats whose valid-bit width matches decoded samples. Invalid or truncated inputs are rejected.
- Hardened shared/ordinary ArrayBuffer playback fallback and added regression coverage for seek cursor continuity and priming.
- Kept execution ownership explicit: the Studio UI uses `UnifiedLocalAsrWorkflowService`; server processing routes use `UnifiedProcessingOrchestrator`; Cloud ASR remains disabled by local-only policy and its server endpoints return 410 rather than implying an active provider.

## Changed files

- Build and CI: `.github/workflows/avapardaz-quality-gates.yml`, `.github/workflows/ci-quality-gate.yml`, `package.json`, `package-lock.json`, `bun.lock`.
- Public audio-runtime boundary and playback: `packages/audio-runtime/index.ts`, `packages/audio-runtime/src/StreamingPlaybackPumpController.ts`, `packages/audio-runtime/src/StreamingPlaybackPumpController.test.ts`.
- Application package-boundary imports: `src/App.tsx`, `src/components/DspControlRack.tsx`, `src/components/TranscriptPanel.tsx`, `src/ui/desktop/DesktopAudioStudioApp.tsx`, `src/ui/mobile/MobileCompanionWorkspace.tsx`, `src/ui/processing/InteractiveProcessingAndEqPanel.tsx`.
- Audio memory, channel, and playback: `src/audio-engine/SharedRingBuffer.ts`, `src/audio-engine/SharedRingBuffer.test.ts`, `src/contracts/v1_2.ts`, `src/engine/audioPipelineHardening.test.ts`, `src/engine/peakPyramid.ts`, `src/engine/peakPyramid.test.ts`, `src/engine/streamingIngest.ts`, `src/engine/streamingIngest.memory.test.ts`, `src/runtime/memory/MemoryBudgetManager.ts`, `src/runtime/memory/MemoryBudgetManager.test.ts`, `src/workflow/AudioImportCoordinator.test.ts`.
- WAV and Smart Edit resource lifecycle: `src/workflow/WavNativeDecoder.ts`, `src/workflow/WavNativeDecoder.test.ts`, `src/workflow/SmartAudioEditHttpRouter.ts`, `src/workflow/SmartAudioEditJobManager.ts`, `src/workflow/SmartAudioEditJobManager.resourceLimits.test.ts`, `src/workflow/SmartAudioEditPipeline.ts`.
- Related test expectation updates: `src/lifecycle/__tests__/Phase1CH_1CI_InstallerUpdateAndBeta.test.ts`, `src/shahab/ShahabStage1AuditExecution.test.ts`.

## Validation executed

| Command | Result |
| --- | --- |
| `npm ci --no-audit --no-fund` | Passed; installed 311 packages. |
| `bun install --dry-run --frozen-lockfile` via `npx --yes bun` | Passed with Bun 1.4.5. |
| `npm run typecheck` | Passed. |
| `npm run lint` | Passed; repository lint script runs typecheck. |
| `npm test` | Passed: Vitest 32 files / 135 tests; Node unit suite 873 tests, 849 passed, 0 failed, 24 skipped. |
| `npm run test:quality-gates` | Passed: 1 file / 32 tests. |
| `npm run test:separation` | Passed: 35 tests. |
| `npm run build` | Passed; required production release assets exist. |
| `npm run build:cloudflare` | Passed. |
| Focused WAV and playback tests | Passed: 6 tests, including mono/stereo, truncated RIFF, extensible WAV, RF64 ds64 bounds, memory release, and exact seek cursor progression. |
| `git diff --check` | Passed. |

## External validation limitation

The native release installation/inference scenario was skipped by its fixture guard because the required native Sherpa runtime, verified model files, and sample WAV are not provisioned in this environment. No native release inference result is claimed. The test can be made strict in a provisioned release environment with `AVAPARDAZ_REQUIRE_NATIVE_RELEASE_TESTS=1`.
