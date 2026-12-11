# SHAHAB Product Roadmap & Execution Baseline

**Date:** 2026-12-06  
**Repository:** `bijanbijane/Audiocode`  
**Target branch:** `main`  
**Implementation baseline HEAD:** `d15ad357a3c80d923f237a7850fe89c4b721db4e`  
**Status:** Streaming timestamp integrity correction — implementation verified by CI; real native streaming acceptance pending  
**Scope:** SHAHAB / شهاب, Persian-first local ASR and acoustic synchronization

## 1. Product decisions

- Product and engine name: **SHAHAB / شهاب**.
- Current v1 product direction: Persian-first local speech recognition.
- User-selected base model for the current lightweight phase: **Reza2kn/Shenava-Rizeh v1.0, FastConformer CTC INT8**, approximately 36.43 MiB (38,183,269-byte ONNX weights), Apache-2.0.
- The model's reported benchmark result is 5.71% normalized Persian CER and RTF 0.036 on the documented 25-clip FLEURS dev evaluation. These are dataset- and environment-specific measurements, not a general accuracy guarantee.
- Multilingual models, higher-capacity quality models, and additional language routing are future-phase work. They must not silently replace the lightweight Persian baseline.
- Audio-to-text synchronization is a core product capability, but exact word boundaries must be supported by acoustic evidence. No proportional or fabricated timestamps are acceptable.

## 2. Verified repository baseline

- GitHub repository access is available with push permission.
- Default branch is `main`; branch protection was reported disabled by the GitHub branch endpoint.
- Baseline HEAD: `ed50b692f439f46f87e6377fc6b997001ed5a309`.
- No root `AGENTS.md` was found in the repository tree.
- The repository contains React 19, Vite 8, TypeScript 6, Node.js >=22, Vitest, Node test runner, and Playwright scripts.
- `onnxruntime-web@^1.31.1` is present in the current `package.json`. Older audit text claiming it is absent is stale and must not be used as current evidence.
- Model weights are intentionally not committed to Git; model installation and integrity verification are handled outside source control.

## 3. Phase 0 — current-state findings

### 3.1 Model selection and runtime divergence

**Historical baseline at the original audit HEAD:**

- Browser installation already provisioned Shenava-Rizeh INT8 into OPFS through the local model artifact API.
- The default server manifest and release installer still pointed to Shenava-Koochik FP32, creating a split model identity and an oversized v1 package.

**Current implementation state:**

- Native model discovery recognizes Shenava-Rizeh as `AVP_MODEL_LITE` and uses pinned artifact provenance:
  - `model.int8.onnx`: 38,183,269 bytes, SHA-256 `6bdd4ab80626ddfe0b19338a5c96fcc4f2021ad78899cece20a805a48dc5250d`
  - `tokens.txt`: 12,236 bytes, SHA-256 `8e192963f6e666dfa5721e5cbd4710bc1ef592460a45f08cefc94b2db16a6954`
- `SHAHAB_FA_LITE_MANIFEST`, native Persian model routing, and the server runtime identity now select Shenava-Rizeh INT8.
- The release packager now treats Shenava-Rizeh as the sole Persian model in the v1 installer payload; Koochik remains outside the installer package.
- The installer build now requires verified model weights, vocabulary, license, attribution notice, and model manifest. CI is being updated to provision and verify these artifacts before cross-target packaging.

**Remaining verification:**

- The latest Rizeh-only installer build and release-package integrity run must pass.
- Real Shenava-Rizeh inference through the intended product route is not yet verified.
- Keep word-level timestamps disabled unless native acoustic timing evidence is validated on real audio.
### 3.2 Alignment capability

**Observed in source and reports:**

- `src/ai-engine/PersianCtcForcedAligner.ts` contains a CTC Viterbi aligner that accepts frame-level log-probabilities.
- `src/shahab/ShahabAlignmentEngine.ts` defines the `CtcLogProbEvidence` input contract and consumes genuine frame-level evidence when a caller supplies it; it does not implement a production evidence provider. The pinned Sherpa `ys_log_probs` field is token-level confidence data, not frame-level CTC evidence.
- The active RNN-T Zipformer path is not a source of exact CTC frame-level log-probabilities.
- Existing controlled synthetic tests verify algorithm behavior, but the repository reports no human-annotated Persian gold corpus for real-world boundary accuracy.
- Existing Rizeh reports describe native token timing evidence, but that is not equivalent to a verified acoustic start/end boundary for every word.

**Required remediation:**

- Establish whether the selected Rizeh + Sherpa runtime exposes usable token durations or frame-level CTC evidence in the actual production inference path.
- If token spans are available, preserve their native granularity and quantify uncertainty; otherwise use a dedicated compatible aligner or report timing as unavailable.
- Connect the alignment service to the actual transcript workflow and invalidate alignment when source audio or transcript revisions change.
- Evaluate against human-annotated Persian audio before claiming word-boundary accuracy.

### 3.3 Stale or conflicting documentation

- `docs/AVAPARDAZ/ASR-REALITY-AUDIT.md` contains claims contradicted by the current package manifest and newer source paths; it requires a dated superseding audit rather than silent reliance.
- `docs/engineering/shahab/*` records an older repository HEAD and must be treated as historical evidence until reconciled.
- Model benchmark reports are not directly comparable when datasets, hardware, runtime versions, and normalization protocols differ.

## 4. Execution roadmap

| Phase | Objective | Main deliverables | Exit criteria |
|---|---|---|---|
| 0 | Establish trustworthy baseline | Current-path audit, model provenance reconciliation, runtime inventory, test map | No unresolved contradiction about the default model path; each capability labeled observed, inferred, or unknown |
| 1 | Unify lightweight Persian ASR | Shenava-Rizeh model contract, native/browser provisioning alignment, runtime routing, cancellation and chunking regressions | Real inference through the product's intended default route; checksum and license verified; no mock/fallback presented as real inference |
| 2 | Acoustic forced alignment | Evidence-provider contract, CTC/token timing adapter, Persian normalization mapping, mismatch and uncertainty states | Audio-backed alignment integrated into transcript workflow; no fabricated timestamps; real corpus evaluation |
| 3 | Boundary refinement | VAD/silence/phonetic evidence, confidence and ambiguity, manual correction | Improved boundary metrics against human annotations; uncertain boundaries remain visibly uncertain |
| 4 | Timeline integration | Word selection, seek/highlight, edit synchronization, undo/redo and invalidation | End-to-end editing tests prove transcript/audio synchronization and revision safety |
| 5 | Editorial and export capabilities | Punctuation, disfluency annotations, SRT/VTT/text timestamp exports, quality diagnostics | Round-trip export tests and no loss of raw transcript provenance |
| 6 | Future model expansion | Multilingual routing, code-switching, larger quality models, model adapters | Separate model profiles with independent benchmarks, memory budgets and compatibility tests |

## 5. Cross-cutting acceptance criteria

- **Model integrity:** pinned source revision, license, byte length, SHA-256, safe installation, atomic activation and rollback.
- **Inference truthfulness:** distinguish manifest present, weights installed, runtime available, model loaded, inference executed and transcript verified.
- **Privacy:** local inference remains local; no cloud fallback or audio upload without explicit user authorization.
- **Timing integrity:** preserve sample-rate and source-offset lineage; monotonic and sample-bounded intervals; no proportional word timing.
- **Quality:** report WER/CER for ASR and MAE/median/P95 plus coverage for alignment. Coverage is not accuracy.
- **Performance:** measure cold start, RTF, peak RSS, long-file stability and browser/native behavior on declared hardware.
- **Compatibility:** test native and browser routes independently and as integrated product workflows.
- **Regression:** preserve cancellation, retry, model integrity, storage atomicity, user edits and transcript provenance.

## 6. Immediate implementation order

1. Reconcile the current default server manifest with the approved lightweight Rizeh model and existing model discovery/provisioning contracts.
2. Add regression tests for model identity, artifact selection, profile routing and fail-closed behavior when the expected model is missing or corrupt.
3. Verify the default server route and browser route against real model artifacts; do not use mocks as runtime evidence.
4. Trace real token timing output from the Sherpa worker through transcript construction and determine whether it provides usable durations.
5. Connect only verified acoustic evidence to `ShahabAlignmentEngine`; otherwise expose honest segment-level or unavailable timing.
6. Add human-annotated evaluation fixtures and report measured alignment quality.

## 7. Current verification status

| Check | Status | Evidence / limitation |
|---|---|---|
| Repository identity and push permission | VERIFIED | GitHub repository metadata |
| Main branch and baseline HEAD | VERIFIED | GitHub branch endpoint |
| Branch protection disabled | VERIFIED | GitHub branch endpoint |
| Current source/package inspection | VERIFIED | Files fetched from baseline HEAD |
| Local working-tree status | UNAVAILABLE | Remote GitHub inspection cannot establish local uncommitted changes |
| Typecheck, unit tests, build, E2E | NOT RUN | No repository execution environment was used in this inspection |
| Shenava-Rizeh live inference through current default server route | UNVERIFIED | Source shows manifest/profile divergence; no runtime execution in this inspection |
| Real human-gold alignment accuracy | UNAVAILABLE | No approved human-annotated Persian alignment corpus established by this inspection |

## 8. Safety and change policy

- This roadmap does not authorize production deployment, destructive migration, live-data mutation, or release publication.
- Changes must remain limited to SHAHAB and directly affected integration/tests/docs.
- Preserve all existing model profiles until the lightweight default path is migrated and verified.
- Recheck branch HEAD and repository state before each write; never force-push or rewrite history.


## 9. Execution update — 2026-12-06

**Implementation status:** Phase 0 findings recorded; first Phase 1 consistency fixes committed directly to `main`.

### Changes committed

- Added this roadmap and baseline record.
- Changed `SHAHAB_FA_LITE_MANIFEST` from the 458,819,249-byte Koochik FP32 artifact to the approved Shenava-Rizeh INT8 artifact (38,183,269 bytes), using the pinned SHA-256 values already present in repository provenance.
- Changed default Persian model routing to prefer Shenava-Rizeh; larger Koochik remains separately discoverable/selectable.
- Corrected the public inference readiness fallback and server runtime status checks to identify the installed model by its upstream model ID, not the internal `shahab-fa-lite` alias.
- Removed proportional splitting of segment-only transcript text into fabricated word-level timestamps. If acoustic word spans are absent, raw transcript text is preserved and the transcript remains segment-level with no invented word tokens.
- Added regression coverage for the lightweight manifest identity/artifact hashes and segment-only timing behavior.

### Verification after implementation

- GitHub branch `main` advanced from `ed50b692f439f46f87e6377fc6b997001ed5a309` to `dbfd3d8a2563540bb457f070df9bd3b678f5bbf6`.
- GitHub compare reports 8 commits ahead, 0 behind, across 5 changed files (the roadmap plus four source/test files).
- GitHub Actions was triggered for the new HEAD, but the workflow stopped before executing tests: dependency installation failed at `bun install --frozen-lockfile`. Typecheck, build, and dependent test stages were skipped.
- The same frozen-lockfile installation failure is present on the pre-change baseline commit `ed50b692f439f46f87e6377fc6b997001ed5a309`; therefore this is a pre-existing CI blocker, not evidence that the new changes pass or fail typechecking.
- Real Shenava-Rizeh inference through the server route remains **UNVERIFIED**. Human-gold word-boundary accuracy remains **UNAVAILABLE**.

### Next action

Reproduce and diagnose the frozen Bun lockfile installation failure in an actual repository checkout, without changing dependency versions unnecessarily. Then run focused Shahab tests, typecheck, production build, and real-model inference. Only after these pass should the browser/native runtime integration be considered verified.


## 10. Execution update — 2026-12-06 (continued)

### 10.1 CI and root-cause remediation

- Reproduced the frozen Bun lockfile failure. `package.json` had evolved beyond the checked-in `bun.lock`, including root dependencies and overrides for `sharp`, `undici`, and `ws`.
- Regenerated `bun.lock` using the repository's Bun 1.4.5 CI toolchain with `bun install --lockfile-only`; the generated lock was reviewed against the current root workspace manifest before committing.
- Subsequent CI runs successfully passed `bun install --frozen-lockfile`. This removes the prior dependency-install blocker without weakening CI's frozen-lockfile check.
- Added the SHAHAB model-manifest and timestamp-integrity regression test to the web quality workflow.
- CI exposed an existing TypeScript error at `src/App.tsx`: the `StudioLabRouterView` call site omitted required `onSelectTab`. The callback now updates the selected tab and persists the studio route.
- On commit `aa18551526658c72d64f12cff2c3329d318541e1`, the focused SHAHAB tests, TypeScript compilation, production web build, and the Level 2 reliability/unit quality suite passed. Browser E2E and installer qualification were still running in subsequent commits.

### 10.2 Canonical Rizeh provenance and v1 installer alignment

- Added a browser-safe single-source metadata module: `src/asr-core/ShenavaRizehModelMetadata.mjs`. Native runtime discovery, the canonical model catalog, and the SHAHAB manifest now read the same pinned model artifact sizes and SHA-256 values.
- Kept filesystem/hash verification in the Node-only `src/asr-core/ShenavaRizehModelProvenance.mjs`; browser-facing catalog code imports only the data-only module.
- Added `scripts/provision-shahab-rizeh-model.ts`. It obtains the model through the existing safe download/extraction path, verifies both pinned artifacts, records the model manifest, and stages Apache-2.0 license and attribution files. Existing license, notice, or model-manifest files are preserved; conflicting existing metadata fails closed.
- Added `scripts/shenava-rizeh-model-provenance.spec.mjs` to test exact byte length, SHA-256 mismatch, symlink rejection, and missing artifact behavior.
- Changed `scripts/build-release-installer.mjs` so v1 installers bundle Shenava-Rizeh INT8 as the sole Persian ASR model. Koochik is no longer copied into the v1 installer payload; its separate provenance validation remains outside the installer package.
- Updated the cross-target release workflow to provision Rizeh before packaging and verify its model ID, upstream revision, quantization, byte lengths, hashes, and Apache-2.0 license metadata.

### 10.3 Current verification status

| Check | Status | Evidence / limitation |
|---|---|---|
| Frozen Bun lockfile install | PASSED | CI progressed past `bun install --frozen-lockfile` after lock regeneration |
| SHAHAB manifest/timestamp regression test | PASSED | CI focused test step completed successfully |
| TypeScript compilation | PASSED | CI passed after the `onSelectTab` fix on commit `aa18551526658c72d64f12cff2c3329d318541e1`; later provenance/package changes await the latest run |
| Production web build | PASSED | CI production build completed on the same verified commit |
| Level 2 unit/reliability suite | PASSED | CI quality suite completed on the same verified commit |
| Rizeh artifact verifier unit tests | PENDING | Added to the release package job; latest run is queued |
| Rizeh model provisioning in release CI | PENDING | Latest release qualification has not completed |
| Cross-target installer build with Rizeh-only payload | PENDING | Must pass after provisioning and package integrity verification |
| Real Shenava-Rizeh inference through the default product route | UNVERIFIED | Model artifacts are pinned, but no real inference run has yet been recorded in this execution |
| Human-gold word-boundary accuracy | UNAVAILABLE | No approved human-annotated Persian alignment corpus established |

**Repository code baseline before this execution addendum:** `d1525aa26ab745443ea19d80f1bed411bd4a1033` (the documentation update itself will advance `main`).

### 10.4 Next engineering actions

1. Complete the latest CI run for the Rizeh-only installer and inspect its generated package manifest and component hashes.
2. Run an actual Shenava-Rizeh CPU inference through the intended product route; record model load, inference, output text, RTF, memory, and runtime identity separately.
3. Trace native Sherpa token durations through the worker and transcript builder. Do not enable word-level timing merely because a duration field exists; verify the values on real audio.
4. Connect frame-level CTC evidence to forced alignment only if the selected runtime exposes compatible frame-level log-probabilities. Otherwise keep the honest segment-level state.
5. Establish a human-annotated Persian alignment set before publishing boundary accuracy claims.


## 10.5 Execution update — real Rizeh runtime and installer alignment

**Code baseline reviewed:** `d1525aa26ab745443ea19d80f1bed411bd4a1033`

- The v1 Persian selector is fail-closed: a Persian request selects only the SHA-256-verified `Reza2kn/Shenava-Rizeh` artifact. Koochik remains a separate explicit quality profile and cannot silently satisfy a missing Rizeh selection.
- First-run readiness now requires the Rizeh model files and their pinned integrity checks. A Koochik-only installation is correctly reported as `MODEL_MISSING` for the lightweight v1 profile.
- The release installer selects Rizeh when both profiles exist, and its installation manifest keeps the selected Rizeh model identity. The optional Koochik profile is not the v1 default.
- Added a CI provisioner that installs the pinned Sherpa-ONNX runtime and Rizeh artifacts, verifies the runtime/model identities, and requires a real bundled WAV fixture.
- Added a real CPU inference integration test through `ShahabLocalAsrRuntime`. It asserts the selected model ID, offline Sherpa runtime identity, positive duration/processing measurements, non-empty recognized text, and truthful timestamp granularity. Segment-only or untimed results must not fabricate word tokens.
- Pinned the Linux x64 Sherpa-ONNX v2.0.2 runtime archive to 27,230,798 bytes and SHA-256 `c6725b8994a5e559678f72ddffbf1c14b41fc3f6f650618b98eeb61581b63da2`.
- Corrected the installer integration-test fixture to use the same Linux runtime root as the provisioner (`~/.avapardaz/runtime`); the previous `runtime/sherpa-venv` default did not match the extracted archive layout.

### Verification status at this checkpoint

| Check | Status | Evidence / limitation |
|---|---|---|
| Rizeh artifact size/hash metadata | VERIFIED | Shared data-only provenance module and native verifier use the pinned values |
| Linux Sherpa runtime archive pin | VERIFIED | Download path now supplies expected archive bytes and SHA-256 |
| Persian model selection fail-closed | IMPLEMENTED; CI PENDING | Code and registry regression cover unavailable Rizeh with Koochik present |
| First-run Rizeh-only readiness | IMPLEMENTED; CI PENDING | Installer readiness and negative Koochik-only regression updated |
| Real model provisioning and CPU inference | CI PENDING | Dedicated provisioner and integration test are wired into the quality workflow |
| Installer clean-environment fixture path | IMPLEMENTED; CI PENDING | Runtime fixture root aligned to the actual Linux extraction target |
| Latest GitHub Actions | QUEUED | Runs for the current code baseline have not started; no pass is claimed |
| Human-gold word-boundary accuracy | UNAVAILABLE | No approved human-annotated Persian alignment corpus established |

**Checkpoint note:** this table records an earlier pre-inference checkpoint; its `PENDING` and `QUEUED` labels are historical and are superseded by the implementation and CI evidence in Section 10.6.


## 10.6 Streaming token timing integrity (2026-12-06)

### Root cause

The native streaming bridge currently supplies BPE token text and token onset timestamps, but does not supply a complete per-token duration array. The streaming recognizer previously inferred each word end from the next token onset or fixed minimum/terminal padding, then exposed those spans as `WORD`. Those endpoints were estimates, not native acoustic boundaries, and contradicted the project's zero-fabrication timestamp policy.

### Implementation

- `RawSherpaJsonResult` now models optional native token durations.
- `buildStreamingWordsFromSherpaTokens` requires tokens, timestamps, and durations with matching lengths.
- Every timestamp/duration pair must be finite, positive where applicable, monotonic, and contained by the active window.
- Overlapping word spans are rejected rather than shifted to manufacture a non-overlapping timeline.
- If durations are absent or invalid, the helper returns no word spans; the event therefore remains `SEGMENT` while raw BPE tokens and onset metadata remain available for diagnostics.
- The real-streaming integration assertion was corrected to require empty word spans and `SEGMENT` granularity when the runtime does not provide native durations.

### Verification

| Check | Result | Evidence / boundary |
|---|---|---|
| Streaming timestamp helper regressions | PASSED | `shahabWordTiming.test.ts` in AVAPARDAZ Quality & Release Gates run `47627191591` |
| TypeScript compilation | PASSED | Architecture Governance run `47627191584` |
| Vitest, reliability/fault-injection, and E2E quality gates | PASSED | Architecture Governance run `47627191584` |
| Production Web build and release manifest checks | PASSED | Both applicable CI workflows |
| Cross-target unsigned installer/update package build | PASSED | Architecture Governance run `47627191584`; three target packages built and their embedded manifests, hashes, component integrity, and installer syntax verified |
| Real Rizeh inference and Browser-to-Companion route | PASSED | AVAPARDAZ Quality & Release Gates run `47627191591` |
| `Phase1CB_1CC_StreamingAndTimeline.test.ts` real native-streaming execution | PASSED | AVAPARDAZ Quality & Release Gates run `47629503724`, job `146019395914`: `AVAPARDAZ_REQUIRE_NATIVE_SHERPA_STREAMING=1`, native fixtures provisioned, 1C-B-01/02/03 and TC-01..20 all passed (5 tests, 0 skipped) |
| Human-gold Persian word-boundary accuracy | UNAVAILABLE | No approved human-annotated alignment corpus |

**Acceptance boundary:** this correction prevents unsupported word boundaries from reaching the canonical streaming timeline. It does not add forced alignment or establish word-boundary accuracy. Keep Rizeh streaming output at segment granularity until the native streaming runtime actually supplies validated token durations or a separately validated aligner is integrated.
### Real native-streaming acceptance update

The previous verification row above has been superseded by the completed CI evidence on `c7835f400dcdfbceee3eb636f4c8fb3a199f7ec6`:

- Workflow: [AVAPARDAZ Quality & Release Gates run 47629503724](https://github.com/bijanbijane/Audiocode/actions/runs/47629503724)
- Job: `146019395914` — Level 2–4 Real ORT Offline, DSP, Workflow, Linguistic, IPC & Security Suites
- The job explicitly set `AVAPARDAZ_REQUIRE_NATIVE_SHERPA_STREAMING=1`; the test's skip guard therefore could not silently skip a missing native runtime or fixture.
- Real Persian WAV streaming 1C-B-01 passed in about 4.87 seconds; format/chunk handling 1C-B-02 and cancellation 1C-B-03 passed.
- Canonical timeline tests TC-01..TC-20 passed. Combined TAP result: **5 passed, 0 failed, 0 skipped**.
- The adjacent real offline Rizeh inference test also passed (1 passed, 0 failed, 0 skipped).

The native streaming acceptance gap is therefore closed for the tested Linux CI runtime and pinned Persian fixtures. Physical-host acceptance on Windows/macOS remains a separate validation scope; this does not establish human-gold word-boundary accuracy.


## 10.8 Real Rizeh timing granularity — verified runtime result (2026-12-06)

**Verified code commit:** `fc49a1771ff60938f14d0ab2985db6b966d31e53`.

The privacy-safe diagnostic emitted by the real offline inference test reports:

```json
{"timestampGranularity":"SEGMENT","timedTokenCount":0,"sampleRate":16000,"totalSourceSamples":231456,"audioDurationSec":14.466}
```

This is direct evidence that the pinned Shenava-Rizeh Native Sherpa route returned segment-level timing and zero complete timed word spans for the provisioned 14.466-second fixture. It does not mean raw BPE token onsets are absent: Phase-02 measured those onsets, but this runtime path does not provide matching token durations/word ends. The real inference test passed, but it does **not** validate word-level timestamps. The native streaming test also explicitly passed its segment-only behavior when native token durations are unavailable.

### CI evidence on `fc49a1771ff60938f14d0ab2985db6b966d31e53`

- AVAPARDAZ Quality & Release Gates: [run 47632608069](https://github.com/bijanbijane/Audiocode/actions/runs/47632608069) — all three jobs passed, including Level 1, Level 2–4 real ORT/inference suites, and Level 5 CEP/supply-chain checks.
- Real inference job `146029154343`: model/runtime provisioning, real Shenava-Rizeh inference, native streaming/timeline tests, Browser-to-Companion Rizeh inference, real VAD/WeSpeaker/Zipformer checks, and 30-test P0 verification all passed. The Rizeh timing diagnostic above was emitted in this job.
- Architecture Governance: [run 47632608057](https://github.com/bijanbijane/Audiocode/actions/runs/47632608057) — all nine jobs passed, including TypeScript, Vitest, reliability/fault injection, production build/release manifest, native runtime provisioning, binary format checks, and cross-target unsigned package build.
- The Apple Silicon runtime job skipped only its Intel-specific parser fixture; the dedicated macOS Intel job passed that parser fixture. This is a platform-specific conditional skip, not a failed runtime provisioning.

### Product and engineering decision

- Keep the **Native Sherpa Rizeh** path at `SEGMENT`: the verified run returned zero independently timed word spans. Do not set or advertise `supportsNativeWordTimestamps` for this runtime.
- The product also has a distinct **Browser ONNX** path: `BrowserOnnxAsrRuntimeAdapter` → `StudioAsrWorkerClient` → `UnifiedOnnxPersianAsrEngine` reads frame-level `logprobs` and uses `PersianCtcPrefixBeamSearchDecoder.decodeWithWordTimestamps`. The adapter publishes `WORD` when decoded word spans exist. This is recognition-driven timing, not forced alignment of an edited transcript, and the pinned Rizeh model has not yet passed a real Browser-WASM timing/accuracy test.
- In the normal Studio `AUTO_LOCAL` request, `App.tsx` sets `preferNativeCompanionWhenReady: false` (browser-first). When an OPFS-verified Browser model is READY, the resolver selects Browser ONNX; Native Companion remains Advanced/fallback when Browser is unavailable. The sample flow explicitly requests `BROWSER_ONLY`. Shell load starts background SHAHAB OPFS prep via `ShahabBrowserModelBootstrap`.
- Do not infer word-boundary accuracy from either a token-onset grid or the Browser decoder's `WORD` DTO. A human-annotated Persian gold set and MAE/P95 boundary evaluation are still required before precision cuts are accepted.
- The separate SHAHAB Forced Alignment SDK still has no production frame-evidence handoff; its current evidence contract is character-mapped, whereas Rizeh emits BPE vocabulary IDs.
- No production deployment, release publication, model capability upgrade, or physical Windows/macOS acceptance is implied by these CI passes.

## 10.9 CTC evidence handoff audit (2026-12-06)

A source-level trace from the pinned Sherpa-ONNX v2.0.2 worker to SHAHAB alignment distinguishes three different timing paths:

1. The exact upstream v2.0.2 C API contract in `sherpa-onnx/c-api/c-api.h` defines `ys_log_probs` as optional token log probabilities parallel to `tokens_arr`; the C API copies `count` values for emitted tokens. This is token-level confidence evidence, not a frame-by-vocabulary matrix.
2. `companion/shahab_sherpa_worker.py` serializes `result.ys_log_probs` as scalar values in `ysLogProbs`. `LocalSherpaNeuralEngine.ts` carries them as `number[]`; no frame rows or vocabulary dimension are created. The Native Sherpa Rizeh path therefore remains `SEGMENT` when the runtime does not provide complete token durations.
3. A production Browser ONNX recognition path exists: `BrowserOnnxAsrRuntimeAdapter` → `StudioAsrWorkerClient` → `UnifiedOnnxPersianAsrEngine.runFastConformerCtcInference`. It reads the ONNX `logprobs` tensor as frame×vocabulary rows and passes them to `PersianCtcPrefixBeamSearchDecoder.decodeWithWordTimestamps`; the adapter groups those predictions and marks the result `WORD` when spans exist. For `FASTCONFORMER_CTC`, this is recognition-driven word timing from frame logits, not forced alignment of a corrected transcript. **The `WHISPER_SEQ2SEQ` Browser branch is different and currently estimates word times by distributing each timestamp-bounded segment proportionally to word character counts; the adapter still labels non-empty output `WORD`. Those estimates are not acoustic word boundaries and must not be used for precision cuts.**
4. The normal Studio `AUTO_LOCAL` request is browser-first (`preferNativeCompanionWhenReady: false`); Browser ONNX is selected when an OPFS model is READY, and Native Companion is Advanced/fallback. The sample flow explicitly requests `BROWSER_ONLY`. The real Rizeh CI diagnostic exercises Native Sherpa and reports `SEGMENT`; the Browser ONNX conformance test builds a synthetic FastConformer ONNX model, not the pinned 36 MB Rizeh artifact. Real Rizeh Browser-WASM timing remains unverified.
5. `benchmarks/phase02/persian_ctc_aligner.py` is a separate direct-ONNX BPE Viterbi benchmark/annotation tool. `DynamicLengthBatchedCtcRunner.ts` is another frame-logprob consumer, but repository search found its instantiation in tests only. Neither supplies `CtcLogProbEvidence` to the SHAHAB Forced Alignment SDK.
6. The Browser decoder's frame evidence uses BPE token IDs, while `CtcLogProbEvidence.charToVocabId` is character-based. SHAHAB Forced Alignment needs a token-aware evidence contract and validated BPE-to-word mapping; existing Browser word spans are not a handoff to that SDK.
7. A timing-contract inconsistency remains: `CanonicalModelProvenance.ts` declares 4× subsampling (40 ms), while the direct benchmark default and Phase-02 timestamp report use 8× (80 ms); `DynamicLengthBatchedCtcRunner` also defaults to 4×. `UnifiedOnnxPersianAsrEngine` estimates a ratio from input/output frame counts. The canonical Rizeh model manifest declares only the `logprobs` output tensor and no separate valid-output-length tensor; the pinned graph's actual output frame semantics and stride still need real Browser-WASM verification.
8. The stale `ShahabCtcLogProbProvider` header claim was corrected. The benchmark aligner previously fabricated spans when a target could not fit or a Viterbi token state was unreachable; those fallbacks are now removed and regression tests were added. The Python CTC aligner unittest suite is now part of `.github/workflows/avapardaz-quality-gates.yml` (Level 2–4): pinned `numpy==2.1.3` and `onnxruntime==1.20.1` are installed, then `python -m unittest benchmarks.phase02.test_persian_ctc_aligner -v` runs. The six test cases passed in GitHub Actions run `47638621269` for commit `49829d7`.

**Decision:** never reinterpret Sherpa `ysLogProbs` as frame scores. Native Sherpa remains segment-only in the verified fixture. Browser ONNX has a production recognition-driven `WORD` path, but it is not forced alignment and is not yet validated on the pinned Rizeh artifact or human-gold boundaries. Keep the two runtime claims separate and do not claim precision word-cut readiness.

### Next implementation gate

- Run the pinned Rizeh model through the real Browser-WASM adapter and record session input/output names, tensor ranks/shapes/dtypes, output length, model metadata, vocabulary size/order, blank ID, and frame stride.
- Reconcile the 4× versus 8× subsampling declarations and verify whether the pinned graph exposes a valid output-length tensor; do not assume one exists. Confirm that the reported `logprobs` frame count covers only valid input frames before trusting Browser word times.
- Design a versioned token-aware CTC evidence DTO for BPE token IDs, including frame stride, blank ID, vocabulary hash/order, model provenance, and source-audio coverage.
- Validate impossible alignments by failing closed; add tests for short clips, repeated adjacent tokens, invalid token IDs, non-finite scores, and transcript/model vocabulary mismatch.
- Run a real-runtime integration test against the pinned Rizeh model and wire only verified evidence into the SHAHAB SDK; otherwise preserve Native segment-level timing.
