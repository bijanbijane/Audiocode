# TASK-02 SHAHAB Engine — Residual Fix Execution

## Repository baseline

- Repository root: `/workspaces/Audiocode`
- Branch: `main`
- Initial HEAD: `d42806bb28899607100661038652ee087916eef5`
- Implementation commit: `e3ee7be`
- Working tree before implementation: clean
- Remote: `origin https://github.com/bijanbijane/Audiocode.git`
- Local and remote `main`: synchronized before implementation
- Notion was not accessed.

## Local evidence used

The repository's local SHAHAB reports and source were used instead of external project documentation:

- `docs/shahab/SHAHAB_ENGINE01_AUDIT_AND_FLEURS_EVALUATION_2026-11-26.md`
- `docs/shahab/SHAHAB_IMPLEMENTATION_STATE.json`
- `docs/shahab/SHAHAB_MISSION_LOG.md`
- `docs/shahab/SHAHAB_RUNTIME_COMPATIBILITY.json`
- `docs/shahab/SHAHAB_RELEASE_READINESS_DECISION.md`

The exact F-SH finding IDs could not be independently verified against the inaccessible Notion audit structure. No Finding ID is claimed verified from Notion.

## Implemented and verified

### Fix Package 01 — engine identity and runtime integration

- Added `ShahabEngineRegistry` and `createCanonicalShahabEngineRegistry`.
- The registry exposes engine identity, model identity/version/hash, runtime target, capabilities, execution status, and explicit fallback source/destination/reason/outcome.
- The Zipformer entry remains experimental and reports missing assets truthfully.
- The Koochik native CTC entry remains the primary native model entry.
- Updated the Zipformer manifest from `asrInferenceWired=false` to an explicit experimental wiring status.
- Added duplicate-registration and missing-model registry regressions.

### Fix Package 02 — transcript timestamp consistency

- Corrected `ShahabCoreEngine` so it does not synthesize word boundaries from text length when RNNT emission timestamps are missing or malformed.
- Aligned host-neutral core behavior with the native runtime: incomplete emission timing now yields no fabricated timed words.
- Valid timestamp emissions remain monotonic and sample-bounded in the existing native projection tests.

### Fix Package 05 — Persian negation and affirmation protection

- Added an exact adversarial regression for:
  - `نه نه، من امروز نمی‌تونم بیام`
  - `بله بله، من امروز می‌تونم بیام`
- The test verifies that the two sentences remain distinct and that either meaning-changing swap is rejected for automatic application.

## Changed files

- `src/shahab/ShahabEngineRegistry.ts`
- `src/shahab/ShahabEngineRegistry.test.ts`
- `src/shahab/core/ShahabCoreEngine.ts`
- `src/shahab/sdk/ShahabSdk.ts`
- `src/asr-core/PersianLinguisticCorrectionAndLexical.test.ts`
- `src/lifecycle/ModelProvenanceAndDelivery.test.ts`
- `models/persian-zipformer-transducer/1.0.0/manifest.json`
- `docs/AVAPARDAZ/TASK_02_SHAHAB_EXECUTION.md`

## Tests actually executed

| Command | Result |
| --- | --- |
| `NODE_OPTIONS='--require=./scripts/test-env.cjs' npx tsx --test src/shahab/ShahabEngineRegistry.test.ts src/asr-core/PersianLinguisticCorrectionAndLexical.test.ts src/lifecycle/ModelProvenanceAndDelivery.test.ts` | Passed: 12 passed, 1 skipped, 0 failed. The skip is the local Zipformer asset test because three encoder/decoder/joiner weights are absent. |
| `npm run typecheck` | Passed. |
| `npm run lint` | Passed; repository lint runs typecheck. |
| `npm run test:quality-gates` | Passed: 32 tests. |
| `npm test` | Passed: Vitest 32 files / 135 tests; Node suite 881 tests, 857 passed, 0 failed, 24 skipped. |
| `npm run build` | Passed. Existing `__dirname` and large-chunk warnings remain. |
| `npm run build:cloudflare` | Passed. Existing `__dirname` and large-chunk warnings remain. |

## Package status

| Package | Status | Evidence |
| --- | --- | --- |
| FIX-01 Engine identity | IMPLEMENTED AND VERIFIED | Registry and manifest regressions passed. |
| FIX-02 Audio/contract consistency | FIXED_UNVERIFIED for end-to-end runtime | Core timestamp fabrication defect fixed and unit-verified; real model audio remains unavailable. |
| FIX-03 Zipformer decoder parity | BLOCKED | Encoder, decoder, and joiner weights and sample WAV are not provisioned locally. |
| FIX-04 Benchmark integrity | ALREADY SATISFIED in existing source with unresolved external qualification | Repository contains dataset/scorer benchmark infrastructure and local FLEURS evidence; no new benchmark was fabricated or claimed. |
| FIX-05 Persian fidelity | IMPLEMENTED AND VERIFIED | 19 existing adversarial cases plus the exact `نه نه` / `بله بله` regression passed. |
| Integration | FIXED_UNVERIFIED | Full repository builds/tests pass; real native host, model, and staging qualification remain blocked. |
| Staging | BLOCKED | No staging environment or real SHAHAB model/host was available. |

## Blocked external dependencies

- Real Zipformer weights: `encoder.int8.onnx`, `decoder.int8.onnx`, and `joiner.int8.onnx` are absent.
- Real Zipformer sample WAV is absent.
- Sherpa-ONNX reference execution and Python/WASM differential verification could not be repeated with the missing weights.
- A 100-file locked Persian parity set and 300–500 utterance independent fidelity corpus are not available.
- Real Adobe Audition macOS/Windows staging was not available.
- Notion audit Finding IDs and Fix Record storage were not accessible.

## Remaining technical risks

- Zipformer remains experimental and must not be promoted beyond its evidence.
- Koochik native CTC remains the production/native preference documented in the repository.
- Real 60–120 minute memory/RSS evidence and conversational/dialect/noisy evaluation remain external qualifications.
- Word-level timing is not claimable without a real forced aligner.

## Release status

No claim of production readiness or SHAHAB parity verification is made. Local fixes are implementation-complete and the available unit/build suite passes; model, benchmark, host, and staging gates remain outstanding.
