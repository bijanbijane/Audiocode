# R0 Distribution, Installation & Trust Audit

**Date:** 2026-11-28  
**Roadmap:** `AVP-DELIVERY-ROADMAP-1.1`  
**Task:** `R0-DIST-07` — Internal installation and trust model  
**Scope:** Internal V1 only; Adobe Audition CEP + Native Companion + shared Core; macOS and Windows  
**Status:** `IN PROGRESS — platform matrix approved; packaging and trust implementation gaps remain`

## Executive finding

The baseline findings below are retained as a historical snapshot. Follow-up work on PR #7 has since corrected the update-engine trust boundary: the caller-supplied signature-status enum was removed and the orchestrator now requires Ed25519 verification against constructor-pinned public keys. A further follow-up adds strict SemVer anti-rollback/replay checks. However, the end-to-end installer path is still not a verified macOS + Windows internal-release workflow: the package manifest and tarballs remain unsigned, the generated installer does not verify a detached signature against a provisioned trust root, and the full installer remains incompletely integrated with CEP registration and Companion lifecycle.

Do not mark `R0-DIST-07`, `R0-PLATFORM-05`, or `R0-HOST-06` complete based on packaging-engine unit tests or Linux CI alone.

## Verified repository evidence

### 1. Platform target mismatch

- At the time of the initial audit, `ProductionReleaseAndBetaEngine.ts` declared only `darwin-arm64` and `linux-x64`. The follow-up branch aligns it to the owner-approved `darwin-arm64`, `darwin-x64`, and `win32-x64` matrix; the target registry is in `scripts/release-targets.mjs`.
- The owner approved Windows 11 x64, macOS 14/15 Apple Silicon, and macOS 14/15 Intel, all with Adobe Audition 25.x (ADR-027). These target selections are approved; physical-host validation, exact OS build coverage, minimum hardware, and supported audio formats remain unverified or open.
- `packages/audition-cep-plugin/CSXS/manifest.xml` currently declares Audition host `AUDT [22.0,99.9]` and CSXS 11.0. This is a broad compatibility declaration, not a verified host matrix.

### 2. Two different installer paths

**CEP-only package**

- `packages/audition-cep-plugin/scripts/package-plugin.mjs` creates a `.tar.gz` archive and a SHA-256 file manifest.
- The generated release manifest explicitly sets `codeSigned: false` and `notarized: false`; it states that production distribution requires Apple Developer ID, Windows Authenticode, and ZXPSignCmd signing credentials. The prior R0 baseline audit explicitly re-scoped public signing as not automatically mandatory for an internal release; the internal trust policy remains an owner decision, not an assumed production requirement.
- `install-macos.sh` and `install-windows.ps1` copy only the CEP extension files into Adobe's CEP extension directory. They do not install the Companion daemon, native runtime, or ASR models, and they do not register or start a Companion background process.
- Optional beta debug switches set CEP `PlayerDebugMode` for CSXS 11 and 12. This is a machine-wide CEP debug setting, not an AVAPARDAZ-only trust grant; it must remain opt-in and must not be enabled in a production installer.
- The plugin installer scripts use recursive copy/merge rather than a versioned atomic swap. Existing extension files may remain when a later package removes or renames files.

**Full release package**

- `scripts/build-release-installer.mjs` packages the web app, Companion bundle, Sherpa runtime, models, and CEP extension under a versioned, target-specific package directory.
- The follow-up branch generates `installer/install.mjs`, `install-macos.sh`, and `install-windows.ps1`; it rejects OS/architecture mismatches and Node.js below 20. This is still not a verified Windows installer workflow, and it does not register a Windows service/task for Companion.
- The generated `install.mjs` requires Node.js. During this audit its header/help text was corrected to state `Node.js 20 or newer`; the package still does not bundle a Node runtime or a native launcher.
- The generated installer copies the CEP extension into the package's `cep-extension/` directory under the install root; it does not copy it into the actual Adobe CEP extension directory. It also does not register or start the Companion daemon. The separate CEP installer is not invoked by this full installer.
- The installer refuses to overwrite a non-empty target directory. The generated update tarball is a copy of the package with a changed version/build ID; this script does not apply it through `ComponentUpdateOrchestrator`, perform an in-place update, or execute rollback.
- The generated install script previously resolved its own location from `new URL(import.meta.url).pathname`, which is unsafe for portable Windows file URLs. This was corrected on the PR branch in commit `a188667a125dac46b531137cf132b8db5f654910` by using `fileURLToPath(import.meta.url)`. The misleading “Zero-Terminal / Self-Contained” header/help was corrected in `1eab866d127651d5bea1630a98380358a5b66320` to state the Node.js 20+ requirement; a Vitest regression spec was added in `4da63a52631435e9bc9015a58baeda13dc99ab6d` and expanded to assert the runtime requirement. The installer regression spec passed 1/1 in Vitest on PR-head commit `3818431e5b18169a335eed5b54ab56e2e7f9b916` (Architecture Governance run [46131619653](https://github.com/bijanbijane/Audiocode/actions/runs/46131619653)); actual Windows execution remains unverified.
- The packager validates the primary Koochik ONNX model and token file against pinned byte counts and SHA-256 values before copying them into the payload. The package manifest also records build identity, platform/architecture, dirty-worktree state, and per-component SHA-256 hashes. These are useful build-time integrity checks, but the manifest itself is unsigned and the generated installer does not authenticate it against a pinned trust root.

### 3. Update authenticity — baseline gap and current implementation

The first three bullets below describe the original baseline inspected during this audit; they are no longer current for PR #7:

- **Baseline finding (superseded):** `UpdateManifest.signatureStatus` was a caller-provided enum and could be trusted without cryptographic proof.
- **Baseline finding (superseded):** `requireCryptographicSignature` was optional and permissive by default.
- **Current PR #7 implementation:** `UpdateManifest` now requires an Ed25519 signature object. `ComponentUpdateOrchestrator` verifies the canonical manifest with Web Crypto against constructor-pinned raw public keys before download/staging/activation. Missing, malformed, unknown-key, and invalid signatures fail closed. The signed payload binds the key ID, component, version, IPC compatibility floor, artifact SHA-256, byte size, and release notes.
- **Current PR #7 follow-up:** strict SemVer comparison rejects any candidate version that is not strictly newer than the active component version, including same-version replay and downgrade; prerelease ordering is respected.
- **Still open end-to-end:** the CEP/full-package release manifest and installer/update tarballs are still unsigned. The generated installer does not yet verify detached package signatures against a pinned trust root. No production public key is provisioned, and the package acquisition/activation path is not yet wired end-to-end to this verifier.

### 4. Install/uninstall ownership is split

- The CEP-only uninstallers remove the CEP extension directory and a runtime subdirectory under their respective app-support locations; models are preserved unless an explicit remove-models switch is supplied.
- The full package uninstaller removes directories under its own install root, but does not remove a CEP extension that was separately installed into Adobe's actual CEP extension directory.
- Neither installer path registers or removes a macOS LaunchAgent or Windows service/task for Companion. Companion currently has a manual daemon entrypoint at `companion/avapardaz-companion.ts`; the packaged `.mjs` bundle is not wired into OS startup by the inspected installer.
- The CEP-only installers create `Application Support/AVAPARDAZ` or `%LOCALAPPDATA%/AVAPARDAZ` directories but do not populate them with a runtime/model package. The native engine's default roots are `AVAPARDAZ_HOME` (default `~/AvaPardaz`) and `~/.avapardaz`; any future installer must keep install and discovery paths consistent.

## Risk register

| Priority | Gap | Consequence |
|---|---|---|
| P0 | Windows 11 x64 target-specific packaging is implemented on PR #7, but physical Windows 11 + Audition 25.x install/lifecycle acceptance remains unverified | Cannot claim Windows 11 host acceptance or release readiness |
| P0 | Full installer does not install/register the CEP extension or start Companion | A successful file copy does not yield a ready Audition workflow |
| P0 | No end-to-end cryptographic package authenticity (orchestrator Ed25519 is implemented, package signing/installer verification remain open) | SHA-256 manifest alone does not protect against artifact + manifest replacement |
| P1 | No signed/notarized CEP ZXP or signed OS installer | Gatekeeper, SmartScreen, and CEP trust friction; production signing not ready |
| P1 | Update tarball is staged metadata, not an applied atomic update | Update/rollback behavior is not proven by the generated artifact |
| P1 | Node runtime is not bundled and the installer requires Node | “Self-contained / zero-terminal” installation claim is not met |
| P1 | Split install/uninstall paths do not manage the same files or Companion lifecycle | Orphaned extension/runtime or a non-starting Companion is possible |
| P2 | CEP install copy is not atomic and can retain stale files | Upgrade can leave a mixed-version extension |
| P2 | Reproducible archive claim is not demonstrated by the current tar invocation | Repeated packaging may produce different archive hashes |

## Recommended internal V1 direction (proposal, not an approved decision)

1. Keep the pilot explicitly **internal and device-controlled**. Do not publish a public installer or enable auto-update until authenticity verification is implemented.
2. Define one canonical per-user install root and one install manifest. The installer must place the Companion, runtime, models, and CEP extension in locations that match runtime discovery.
3. Provide separate verified macOS and Windows packaging jobs. Do not infer Windows support from a generic Node installer or a Windows binary filename.
4. Use an atomic CEP extension install with a versioned backup and rollback. Preserve user projects, transcripts, source media, and models by default.
5. Make Companion startup behavior explicit. A manual start command is the lowest-risk pilot option; a LaunchAgent / Windows scheduled task should be a separate approved design with clear stop/uninstall behavior.
6. Before enabling an updater, verify a detached signed release manifest against a pinned public key in code. SHA-256 remains necessary for integrity but is not a substitute for authenticity.
7. Keep CEP `PlayerDebugMode` disabled by default and document that enabling it changes a global Adobe CEP trust setting.

## Owner decisions required

| Decision | Options requiring owner selection | Engineering consequence |
|---|---|---|
| Exact platform matrix | **RESOLVED (ADR-027):** Windows 11 x64, macOS 14/15 arm64 + Intel, Adobe Audition 25.x | Determines native binaries, runtime packaging, and live acceptance matrix |
| Internal signing policy | Controlled unsigned pilot with explicit risk acceptance vs obtain Apple Developer ID / Authenticode / ZXPSignCmd credentials | Determines installer formats, Gatekeeper/SmartScreen behavior, and release trust gate |
| Companion startup | Manual user launch vs OS user-level background startup | Determines LaunchAgent / Task Scheduler integration and lifecycle ownership |
| Update policy | Manual versioned install with backup vs signed atomic auto-update | Determines rollback, signing, and recovery implementation |
| Node dependency | Require a preinstalled supported Node runtime vs bundle a runtime / compile a launcher | Determines whether “self-contained” installation is achievable |

## Next engineering steps after decisions

1. Produce and qualify a per-platform dependency manifest and native runtime payload for each approved target.
2. Implement a single install/uninstall orchestrator that registers the CEP extension, installs the Companion/runtime/models, and never deletes user data implicitly.
3. Add Windows packaging and a Windows-native install/verification job; separately validate macOS arm64 and any approved Intel target.
4. Add actual detached-signature verification with a pinned trust root; require it for updates.
5. Add integration tests for clean install, repair, upgrade, rollback, and uninstall on each approved OS.
6. Perform live Audition acceptance on authorized physical macOS and Windows hosts.

**No installer was executed on a user's machine, no signing credentials were used, and no production or live-service operation was performed during this audit.**


## 8. Owner decision and target-specific packaging implementation (2026-11-28)

### 8.1. Approved internal host matrix

The project owner approved the following exact target matrix for internal V1:

| Target ID | OS | CPU architecture | Adobe Audition |
|---|---|---|---|
| `darwin-arm64` | macOS 14 / 15 | Apple Silicon | 25.x |
| `darwin-x64` | macOS 14 / 15 | Intel | 25.x |
| `win32-x64` | Windows 11 | x64 | 25.x |

This resolves the previous owner decision about platform/architecture selection. It does **not** convert any target to VERIFIED or ACCEPTED; physical-host and Audition validation remains outstanding.

### 8.2. Code changes on the follow-up engineering branch

Branch: `feat/r6-target-specific-release-packaging`, based on the reviewed R0 documentation head.

- Added `src/asr-core/NativeReleaseTargets.mjs` as the shared source of truth for the three approved targets and pinned Sherpa runtime archive provenance; `scripts/release-targets.mjs` remains a compatibility re-export.
- Added tests for the exact matrix, target artifact selection, unsupported target rejection, and runtime-target mismatch rejection.
- Updated `scripts/build-release-installer.mjs` to select native runtime artifacts from the explicit release target rather than the packager host, require `AVAPARDAZ_SHERPA_RUNTIME_TARGET` to match, include target/build-host identity in the package manifest, and suffix package/update artifacts with the target ID.
- Generated installers now reject a mismatched OS/CPU and Node.js versions below 20 before copying payload files.
- Added a Windows PowerShell installer wrapper (`install-windows.ps1`) alongside the macOS wrapper.
- Added `scripts/provision-release-native-runtime.ts` to download the exact pinned asset, verify byte count and SHA-256, safely extract it, validate all Mach-O/PE binaries and shared libraries, write a runtime manifest, and execute a real `--help` smoke test.
- Updated `LocalSherpaNeuralEngine.installShenavaRizehRuntime()` to provision the approved macOS and Windows targets; Linux x64 retains its existing development/runtime path.
- Fixed Companion discovery of Windows DLLs and `PATH` loading; macOS supports versioned dylibs and `DYLD_LIBRARY_PATH`.
- The packager now copies all target shared libraries and prefers the verified target-specific runtime directory.
- Updated `ProductionReleaseAndBetaEngine` release metadata to `darwin-arm64`, `darwin-x64`, and `win32-x64`.

### 8.3. Build invocation contract

For each package, set all of the following explicitly:

- `AVAPARDAZ_TARGET_PLATFORM`: `darwin` or `win32`
- `AVAPARDAZ_TARGET_ARCH`: `arm64` or `x64`
- `AVAPARDAZ_SHERPA_RUNTIME_TARGET`: exact target ID, such as `win32-x64`
- `AVAPARDAZ_SHERPA_RUNTIME_DIR`: target-specific runtime root containing `bin/`, `lib/`, and a verified `runtime-manifest.json`.
- Optional `AVAPARDAZ_SHERPA_RUNTIME_LIB_DIR`: explicit shared-library directory override.

Before packaging, run `bunx tsx scripts/provision-release-native-runtime.ts` on a native host matching the requested target. The provisioner verifies the pinned upstream archive's exact byte count and SHA-256, checks all native binary/library architectures, writes the runtime manifest, and executes the real Sherpa CLI `--help` smoke test. The package builder rechecks the manifest and every binary/library hash, then embeds the manifest in the final payload. The manifest is a local provenance record; final release signing and trust-root verification remain separate mandatory gates.

The explicit runtime-target variable is a build provenance assertion, not cryptographic proof that the binary bytes truly match the target. The package still needs artifact-level inspection/signing and execution on the destination OS. Cross-target packaging must never reuse the host's native runtime merely because a filename happens to exist.

### 8.4. Remaining blockers

- Official Sherpa-ONNX v2.0.2 runtime archives are now pinned by byte count and SHA-256 and were downloaded, extracted, architecture-checked, and smoke-tested on hosted macOS 15 arm64, macOS 15 Intel, and Windows Server 2025 x64 runners.
- The full release packager itself has not yet been executed end-to-end because the production web build and verified Persian model payloads were not available through this repository-only workflow.
- Windows 11 physical-host installation is not yet tested; the Windows runtime smoke ran on Windows Server 2025 x64. macOS 14 is not available as a current GitHub-hosted runner; physical macOS 14/15 acceptance remains required.
- Adobe Audition 25.x integration remains unverified on all three target IDs.
- Internal signing/trust policy, pinned signature verification for the final product package, Companion startup registration, CEP registration into the host's actual extension directory, and atomic update/rollback integration remain open.

The platform matrix is **APPROVED**, but platform support is still **NOT VERIFIED**. R0 distribution work remains IN PROGRESS.


### 8.5. Native binary architecture verification and CI evidence (2026-11-28)

The follow-up implementation adds `scripts/verify-native-binary.mjs`:

- macOS: parses thin Mach-O CPU type and Universal/Fat Mach-O architecture slices; accepts only the requested `arm64` or `x64` slice.
- Windows: validates the DOS header, PE signature, and PE Machine field; the current approved Windows target is `x64`.
- The packager validates the Sherpa executable and every shared library, requires the target-specific runtime manifest, rechecks all recorded hashes against the pinned release asset, and embeds that manifest in the release payload.
- A missing ONNX Runtime library now fails explicitly. The prior check tested only whether a non-empty path string existed, which could never detect a missing file.
- Synthetic regression coverage includes Mach-O arm64, Mach-O x64, Universal Mach-O, PE x64, missing/malformed binaries, and architecture mismatch.

**Automated evidence on PR #7 head `4959fdddb3f3a7205a800e80562de76b282aa2ec`:**

| Workflow | Result |
|---|---|
| AVAPARDAZ Quality & Release Gates | SUCCESS |
| Architecture Governance, Reliability & Release Quality Gate | SUCCESS |
| TypeScript compilation / lint | PASS |
| Vitest | 26 files / 109 tests PASS |
| Native binary verifier suite | 4 tests PASS |
| Unit / reliability / fault-injection | PASS |
| End-to-end quality gates | PASS |
| Production build and release manifest verification | PASS |
| Audition CEP manifest / CSP hygiene | PASS |

The first two CI attempts exposed a nested-template syntax error and then strict TypeScript fixture typing errors; both were corrected before the successful head above. These results validate the code paths and synthetic fixtures on GitHub's Linux runner. They do **not** prove that supplied native runtime payload bytes are valid for any of the three destination operating systems, nor do they replace execution on physical macOS/Windows hosts with Audition 25.x.

Remaining gates are unchanged: real target runtime acquisition/build, artifact provenance/signing, physical-host installation and update/rollback tests, CEP host registration, and Companion startup/lifecycle validation.


### 8.6. Cross-platform parser CI

A dedicated CI matrix was added to `.github/workflows/ci-quality-gate.yml` for the R6 qualification PR:

- `ubuntu-latest`
- `macos-15` (Apple Silicon)
- `macos-15-intel`
- `windows-latest`

The matrix installs the frozen Bun dependencies and runs `bunx vitest run scripts/verify-native-binary.spec.ts`, recording each runner's `process.platform` and `process.arch`. It is scoped to PR head `feat/r6-target-specific-release-packaging` so the stacked R0 baseline PR does not run a test file that exists only in the follow-up branch.

This matrix validates parser behavior and filesystem/test portability across hosted OS runners using synthetic Mach-O/PE fixtures. It does **not** build Sherpa native binaries, verify downloaded production payloads, or replace physical host installation tests. The first `macos-14` job was cancelled before steps started; after switching to `macos-latest`, all three matrix jobs completed successfully on the latest qualification run.


**Successful cross-platform evidence on PR #7 head `5d31165ee455f288c8de67baeb8b1c086fc21f62`:**

| Hosted runner | Actual runtime | Result |
|---|---|---|
| macos-15 | `darwin-arm64` | 5/5 tests PASS |
| macos-15-intel | `darwin-x64` | 5/5 tests PASS |
| ubuntu-latest | `linux-x64` | 5/5 tests PASS |
| windows-latest | `win32-x64` | 5/5 tests PASS |

The macOS runner was Apple Silicon. The Windows runner was x64. This proves the parser tests execute successfully on those runner environments, not that the product's target-native Sherpa/ONNX payloads have been built or installed there.


### 8.7. Official runtime assets — provenance and real host smoke tests

The runtime source is the official [k2-fsa/sherpa-onnx v2.0.2 release](https://github.com/k2-fsa/sherpa-onnx/releases/tag/v2.0.2). The archive byte counts and SHA-256 values below are pinned in `src/asr-core/NativeReleaseTargets.mjs` and checked before extraction:

| Target | Release asset | Bytes | SHA-256 |
|---|---|---:|---|
| `darwin-arm64` | `sherpa-onnx-v2.0.2-osx-arm64-shared-no-tts.tar.bz2` | 20,197,239 | `1a803809572335ef545978b62b0271ad119969fef6f9153a94c174c3adc95608` |
| `darwin-x64` | `sherpa-onnx-v2.0.2-osx-x64-shared-no-tts.tar.bz2` | 22,763,064 | `c1f69c0752ec7deef44eb8662e4489330513e514c64db5251879950e77066eaf` |
| `win32-x64` | `sherpa-onnx-v2.0.2-win-x64-shared-MT-Release-no-tts.tar.bz2` | 26,896,305 | `6a71d5ef016e544026d6505486d9fa42177ad989238adc6e4bd2eebfb6947416` |

**Real runtime provisioning evidence on PR #7 head `5d31165ee455f288c8de67baeb8b1c086fc21f62`:**

| Product target | Hosted runner / actual runtime | Binary and libraries | `--help` smoke |
|---|---|---|---|
| `darwin-arm64` | macOS 15 / `darwin-arm64` | Mach-O arm64; 3 dylibs | PASS |
| `darwin-x64` | macOS 15 Intel / `darwin-x64` | Mach-O x64; 3 dylibs | PASS |
| `win32-x64` | Windows Server 2025 / `win32-x64` | PE x64; 2 DLLs | PASS |

For every target, the provisioning job verified the archive's exact byte count and SHA-256, safely extracted it, checked the executable and all shared-library architectures, and ran the actual Sherpa CLI `--help` command successfully. No binary payloads were committed to the repository.

The safe extractor continues to reject symlinks by default. For these pinned native archives only, it accepts same-directory relative symlinks under a `lib` directory and materializes them as regular files; absolute links, parent traversal, link chains, hardlinks, and links outside `lib` remain forbidden.

### 8.8. Latest CI checkpoint — PASS

Latest fully validated PR #7 CI head for the full native + package matrix: `b60afa999b7a0892c81742ac8710b893cdbac4ba`.

Both applicable GitHub Actions workflows completed with `SUCCESS`:

- **AVAPARDAZ Quality & Release Gates:** Levels 1–5 all PASS, including production web build, ORT/ASR/DSP, IPC/security, CEP packaging and supply-chain gates.
- **Architecture Governance, Reliability & Release Quality Gate:** Vitest 31 files / 134 tests PASS (including CPU preflight regression cases); Node unit/reliability/fault-injection suite 32 tests PASS; TypeScript compilation, zero-circular dependency check (730 files), SBOM generation, license audit, production build, E2E quality gates and release-manifest verification PASS.
- The same Architecture workflow's native binary parser matrix passed on Ubuntu, macOS 15 arm64, macOS 15 Intel, and Windows x64.
- Its three real native runtime provisioning jobs passed on macOS 15 arm64, macOS 15 Intel, and Windows Server 2025 x64, including pinned archive SHA-256/byte verification, binary/library architecture validation, actual CLI `--help` smoke tests, and CPU feature probes (`NEON`, `AVX2`, `AVX2`) on the corresponding hosts.
- **Cross-target Internal Installer Package Build:** PASS. Built unsigned Installer and Update tarballs for all three targets (six packages total); verified every tarball byte length/SHA-256 and the embedded target/model provenance. All three targets printed `hashes, embedded manifest, installer syntax and provenance PASS`; generated `install.mjs`, `uninstall.mjs`, and CPU helper passed `node --check`, macOS shell wrappers passed `bash -n`, and the manifest-only CI artifact was uploaded (artifact ID `15263232073`).

The earlier stale source assertion and malformed symlink test fixture were corrected; the full native/runtime/package and installer syntax verification run is green. This does **not** mean the full release installer or physical Adobe hosts are accepted.

GitHub-hosted macOS 14 runners are retired; current CI validates macOS 15 arm64 and Intel. Windows hosted smoke is Windows Server 2025, not Windows 11. Physical-host and Audition acceptance remain separate gates.


### 8.9. CPU floor and runtime manifest integrity

The shared target registry declares `requiredCpuFeatures`: `NEON` for `darwin-arm64`, and `AVX2` for the two x86_64 Audition 25.x targets. These are now actively probed: Intel macOS uses `sysctl -n hw.optional.avx2_0`; Windows x64 uses `IsProcessorFeaturePresent(PF_AVX2_INSTRUCTIONS_AVAILABLE=40)` through PowerShell; Apple Silicon accepts NEON as an AArch64 baseline only for `darwin-arm64`. Unsupported feature/target pairs fail closed. The generated installer performs this check before creating or copying installation files.

The provisioner runs the CPU probe on the actual target host and records `cpuFeatureProbe.required/checked` in `runtime-manifest.json`. The package builder requires those values to match the target's required features, checks target ID, pinned archive name/bytes/SHA-256, executable hash, ONNX library hash, and the complete shared-library set and hashes. It embeds the verified manifest and CPU probe evidence into the package payload and package manifest. This is local build provenance/integrity validation; release signing and trust-root verification are still mandatory and not implemented.


### 8.10. Koochik model license provenance

The Koochik model's initial upstream README at revision `b67cd889f37746469b1396cf4236682aec72fd6d` declared `cc-by-nc-4.0`, while later repository metadata was inconsistent. The author published the verified corrective commit [`158e40e9ccf166c3655b7f4cd2abbfc7bbc87f7a`](https://huggingface.co/Reza2kn/Shenava-Koochik-v1.0-sherpa-onnx/commit/158e40e9ccf166c3655b7f4cd2abbfc7bbc87f7a), changing README frontmatter to `apache-2.0` and adding the Apache 2.0 LICENSE file. The commit changes only README and LICENSE; the existing pinned model/token blobs remain unchanged.

The new provisioner pins this exact revision and verifies:
- model ONNX bytes/SHA-256 and tokens bytes/SHA-256,
- README frontmatter says `apache-2.0`,
- LICENSE contains the Apache License 2.0 text,
- model manifest records repository, immutable revision, license and hashes.

The package builder now refuses an unmanifested model directory and embeds README, LICENSE and `model-manifest.json` in the release payload. CI has a cached Koochik provisioning/license-validation job; its first run is pending after the workflow update. The CI provenance/license job passed on run `46144552901`. Details: `MODEL-LICENSE-AUDIT-2026-11-28.md`.


### 8.11. Cross-target package build and manifest integrity — PASS

On PR #7 head `b60afa999b7a0892c81742ac8710b893cdbac4ba`, the `Cross-target Internal Installer Package Build` job completed successfully after the three verified runtime artifacts and pinned Koochik model were downloaded.

| Target | Installer tarball | Update tarball | Integrity / provenance |
|---|---:|---:|---|
| darwin-arm64 | 444.50 MiB | 444.50 MiB | PASS |
| darwin-x64 | 446.04 MiB | 446.04 MiB | PASS |
| win32-x64 | 442.00 MiB | 442.00 MiB | PASS |

For all six packages, CI recomputed the tarball byte length and SHA-256, checked target ID, immutable Koochik revision and Apache-2.0 license metadata, and emitted a PASS line for each target. The `avapardaz-target-release-manifests` artifact was uploaded (artifact ID `15263232073`). The unsigned tarballs remained in the ephemeral runner workspace and were not published.

The corrected schema assertion reads `packageManifest.components.primaryPersianAsrModel`; the earlier root-level assertion was incorrect. This closes the hosted CI package-build and integrity gate, not signing, installation, update activation, or physical-host acceptance.

Latest fully validated feature head: `b60afa999b7a0892c81742ac8710b893cdbac4ba`. Architecture Governance run `46144552901` completed SUCCESS; all three CPU probes and all six unsigned Installer/Update package integrity checks passed.


## Follow-up engineering update — 2026-11-28 (PR #7)

### Update-orchestrator trust boundary

The original caller-controlled `signatureStatus` gap described in the historical baseline was fixed. The current orchestrator verifies a real Ed25519 signature against a constructor-injected trust store before any download, staging, or activation. The canonical payload binds update identity and artifact metadata. Trust roots are validated and copied on construction; no private or production key material is committed.

### Anti-rollback and replay protection

A signed update is not automatically authorized to move a component backwards. The orchestrator now compares the candidate and active versions using strict SemVer precedence after signature verification and before download. It rejects:
- Any lower version (downgrade).
- The exact active version (replay).
- Malformed or non-comparable versions (fail closed).

Prerelease precedence is covered: `2.0.0-beta.2` is newer than `2.0.0-beta.1`. Regression tests assert that downgrade/replay attempts do not invoke the download callback and that a valid prerelease upgrade succeeds.

Implementation commits:
- `59229a17eafc591f8de15f91e0c96b26a5657688` — anti-rollback/replay implementation and initial regression tests.
- `14ede6a1ea194ca71a76f2a1915c1701655248d6` — strict SemVer parser escaping and safe-integer guard.

### Validation status

The source change is committed to PR #7. CI runs triggered by the latest head `14ede6a1ea194ca71a76f2a1915c1701655248d6` are running; do not treat the anti-rollback change as validated until both required workflows complete successfully.

### Remaining blockers

- No owner-approved production Ed25519 public trust root is provisioned.
- Key rotation, revocation, and emergency recovery policy remain open.
- Release package manifests, installer/update tarballs, and generated installer-side signature verification remain unsigned/unimplemented.
- Physical Windows 11 and macOS 14/15 installation, repair, upgrade, rollback, uninstall, and live Adobe Audition 25.x CEP/Companion acceptance remain unperformed.


## Recovery cleanup hardening — 2026-11-28 (PR #7)

A follow-up review found that the interrupted-update recovery path previously cleared `stagingDir` from the in-memory component slot without deleting the staged bytes from disk. This could orphan large unsigned update artifacts after a crash and incorrectly imply that cleanup had completed.

The recovery contract is now asynchronous and requires a runtime/filesystem adapter callback, `recoverInterruptedArtifact(context)`. The adapter receives the component, exact interrupted state, active and previous-known-good versions, candidate version, and staging path. This is intentionally broader than blind directory deletion: after `UPDATE_ACTIVATING` or `UPDATE_VERIFICATION_PENDING`, the staging path may have become the active installation. The adapter must reconcile the actual active pointer to the previous known-good installation when necessary, then remove only abandoned staging or partial-download data. It must never delete a directory merely because it was once recorded as a staging path.

Only after the adapter completes successfully does the orchestrator transition to `UPDATE_ROLLED_BACK` and clear the candidate/staging references. If adapter recovery fails, it throws `INTERRUPTED_UPDATE_RECOVERY_FAILED` and preserves the interrupted state and references so recovery can be retried. This prevents the state machine from claiming that an in-memory version change performed a physical rollback.

Regression coverage verifies the full recovery context is passed to the adapter and that a failed adapter preserves the interrupted state/path and can be retried.

Implementation commits:
- `947d670db46b269e63933818a275596b66b0c9aa` — require physical staging cleanup during interrupted-update recovery.
- `e53d2936b324ce1e83c2c6792075fa9ab0b8608b` — test cleanup success, failure preservation, and retry.

Validation on exact head `e53d2936b324ce1e83c2c6792075fa9ab0b8608b`: Architecture Governance run `46161082812` was queued at the time of this update. Do not treat this change as validated until the workflow completes successfully. The prior head `0bb931cf8b265a0dbfa7af41d69826c34c2c0321` passed AVAPARDAZ Levels 1–5 and all 10 Architecture Governance jobs, including all six unsigned package integrity checks.

The adapter is the runtime/filesystem boundary: production startup wiring must supply an implementation that safely restores the previous active pointer when activation may have started, validates all paths against application-owned roots, and removes only abandoned artifacts. This code change does not itself prove physical-host startup wiring or production filesystem behavior.

## 2026-11-28 — Journaled component activation (implementation, pending CI)

AvapardazPackageUpdateManager no longer removes the active component directory before copying the staged payload. It prepares an activation directory beside the target (same parent/filesystem), records phase markers under the immutable backup slot, moves the previous target aside, and renames the prepared directory into place. A manager constructed during startup scans unfinished activation journals and restores the backed-up component plus installation manifest before proceeding. A committed marker prevents recovery from rolling back a completed update.

A regression test simulates a crash after the new directory is visible but before the activation is committed, then constructs a fresh manager and verifies restoration of the previous companion payload and removal of the journal.

**Limitations / acceptance criteria still open**
- The two directory renames are not a single atomic exchange: there can be a short missing-target interval. Recovery is fail-closed on the next manager construction, not zero-downtime.
- Journal phase markers are filesystem directory entries; explicit file/directory fsync durability is not implemented, so sudden power-loss durability is not yet established.
- Startup recovery is currently wired to AvapardazPackageUpdateManager construction. Production bootstrap must instantiate it before any component consumer opens the installed paths; that wiring still needs an end-to-end host test.
- Native filesystem semantics, permissions, antivirus/file-lock behavior (especially Windows), and actual process-kill recovery require platform-native validation.
- CI for the new commit is pending; do not treat the regression test as passed until the relevant workflow reports success.

Follow-up hardening: the staging path is now deterministically derived from the backup ID, and the PREPARED journal marker is written before copying the activation-side staging directory. Startup recovery therefore also removes the original staged payload if the process stops during preparation. Manual rollback now uses the same journaled sibling-directory restoration protocol; a missing prior component is explicitly removed rather than left active. These paths are covered by the recovery regression fixture, with hosted CI still pending.

The recovery regression now covers both critical rename windows: after the new directory has been moved into the target (NEW_MOVED) and after the old directory has been displaced but before the new one is installed (OLD_MOVED). Both are exercised by constructing a fresh manager and asserting the known-good companion payload is restored.
## 2026-11-28 — Rollback backup-path confinement

A security review found that public `rollbackToBackup(backupId)` joined the caller-provided backup ID to the backup root without validating path components. A traversal-shaped ID could therefore address a directory outside the managed backup root if it contained a compatible manifest and component snapshot.

Rollback now validates the backup ID against the known component namespace and a restricted identifier alphabet, resolves it under the managed backup root, and rejects any path whose resolved parent is not exactly that root. Recovery scanning uses the same validated resolver; unknown component prefixes fail closed instead of defaulting to APPLICATION. A regression test creates an out-of-root backup-shaped directory and confirms that `../outside-backup` is rejected without copying its marker into the application directory.

Commits: `4cd5e843f20126d48747ae3b88f8fdf9135eeb59` (path confinement) and `f23fd89748fb9b9868f35deea13dcb1d615f6f5b` (regression test).

## 2026-11-28 — Serialized update, rollback, and startup recovery

### Finding

The update manager previously allowed independent manager instances to run update, rollback, and startup journal recovery concurrently. Those operations share component directories, backup slots, and the installation manifest, so overlapping operations could produce mixed component/manifest state or interfere with activation staging.

### Implementation

- Added an installation-wide cross-process mutex backed by atomic lock-directory creation under the managed backup root.
- Recorded PID, hostname, acquisition time, and a random ownership token in the lock lease.
- A contender fails closed while a same-host owner PID is alive, while an owner is remote/unknown, or while stale-lock recovery is already in progress.
- A provably dead same-host PID can be reclaimed under a separate recovery mutex; an owner file that has not yet appeared is only considered stale after a 30-second creation window.
- Lock release verifies the random ownership token, so one manager does not remove another manager's lease.
- Wrapped update, manual rollback, and interrupted-update recovery in the same lock.
- Automatic rollback inside an update calls the lock-held internal rollback path, avoiding recursive lock acquisition.
- Lock contention returns `UPDATE_OPERATION_LOCKED` for update and a non-mutating failure for manual rollback.

### Regression coverage

- A live same-host PID lease blocks manager startup/recovery.
- A dead same-host PID lease is reclaimed before recovery proceeds.
- A competing manager's update attempt from inside the active update health-check callback is rejected with `UPDATE_OPERATION_LOCKED`; the outer update can then perform its normal automatic rollback.

### Commits

- `c48ac63a875f0e54b359f99a6e5af7c04e5f7395` — cross-process operation mutex and operation serialization.
- `c3b2aeb2613c04ea919b1e3eee6fd7caa413466` — rollback method syntax correction.
- `ca5b1b6c49426a6b32b34acb40f727e5a8dc56e6` — live/stale lock and competing-manager regression tests.
- `6f4e02cc3ff0067cb01538a603f053a7216e03f0` — cleanup if lock-owner lease creation fails.

### Validation and limitations

CI for the lock implementation is running on the branch; do not treat it as validated until both required workflows complete successfully on the exact latest head. Local tests were not run because this execution environment has no mounted repository checkout.

The lock is intentionally fail-closed for remote/unknown owners and malformed owner records. A crash during stale-lock recovery can leave the separate recovery mutex behind and require manual inspection/removal; automatic recovery of that second-level mutex is not implemented. The 30-second missing-owner grace period handles a crash between atomic directory creation and owner-file creation, but this is not a substitute for host-level process-kill testing.

The lock serializes updater operations but does not yet establish power-loss durability. Explicit file and parent-directory fsync, production bootstrap ordering, and physical Windows/macOS process-kill validation remain open. PR #7 remains OPEN / DRAFT / NOT MERGED; `main` and Production are unchanged.


## 2026-11-28 — Journal and activation filesystem durability

### Finding

The activation journal previously relied on ordinary file writes, directory creation, and rename operations without explicit flushes. A successful system call did not establish that journal metadata, backup contents, or directory-entry changes had reached stable storage before the next activation phase was recorded.

### Implementation

- Added synchronous file-descriptor `fsync` for copied backup/staging trees before they become recovery inputs or active payloads.
- Added directory flushes after creating activation phase markers and after component-directory renames/removals.
- Installation manifest and backup manifest writes now use a same-directory temporary file, fsync the temporary file, rename it into place, and fsync the containing directory.
- Activation now flushes the prepared stage tree and target parent after each rename before advancing the journal phase.
- Recovery and manual rollback flush restored trees before rename and flush target parents after transitions.
- COMMITTED cleanup flushes the component parent and backup directory after removing displaced data and journal metadata.

### Platform limitation

On Windows, Node.js does not consistently permit opening directory handles for fsync. The helper explicitly tolerates known unsupported directory-open/fsync errors on Windows; regular files are still fsynced. Therefore, this change improves ordering and file-content durability but does **not** claim full directory-entry power-loss durability on Windows. Actual guarantees depend on filesystem, storage controller, OS, and host testing. No power-cut test has been performed.

### Validation

- Previous exact head `35ac6c068f32c155af26ec68a97543b33d573222`: both AVAPARDAZ Quality Gates and Architecture Governance completed SUCCESS.
- Current source heads `a45e397baf0ab64504f91470b52cd67065b14560` and `46980ffee236481e09023862066d31dde10b38cd` have new CI runs in progress/queued; no validation is inferred from the previous head.
- Local test execution is unavailable because no local repository checkout is mounted.

PR #7 remains OPEN / DRAFT / NOT MERGED. Main and Production are unchanged.

## 8.12. Bun lockfile advisory scan — implemented and CI-verified (2026-11-28)

### Finding

The Level 5 supply-chain gate previously ran `npm audit` only when `package-lock.json` existed. This repository uses `bun.lock`, so the workflow emitted a warning and did not perform a JavaScript dependency advisory scan for the resolved Bun dependency graph.

### Implementation

- Added `oven-sh/setup-bun@v2` to the Level 5 job in `.github/workflows/avapardaz-quality-gates.yml`.
- Replaced the package-lock conditional and warning-only fallback with:
  `bun audit --audit-level=high`.
- The command reads the committed `bun.lock` and does not modify the manifest, lockfile, or installed packages. The gate fails when high or critical advisories are reported by the configured advisory source.
- No dependency versions, `package.json`, `bun.lock`, product runtime code, or signing behavior changed.

### Validation

- Implementation commit: `18328297c8e8b88d0ea49bac22fda2cc85904e91`.
- AVAPARDAZ Quality & Release Gates run [46186251657](https://github.com/bijanbijane/Audiocode/actions/runs/46186251657): all three jobs completed SUCCESS on that exact SHA. Level 5 setup of Bun and the `Audit resolved Bun dependencies for high and critical advisories` step both completed SUCCESS.
- This establishes that the high/critical Bun audit gate executed and returned exit code 0 on that lockfile snapshot. It does not establish the absence of low/moderate advisories.
- Bun's audit command uses the npm advisory endpoint; packages from scoped registries without a compatible advisory endpoint may be skipped. The scan is not a complete reachability or exploitability analysis.
- Local audit was NOT RUN because no local repository checkout was available.

### Remaining SCA policy work

- Add explicit production reachability and exploitability assessment rather than treating every advisory as equally reachable.
- Define severity-based handling for low/moderate findings.
- Require a named exception owner, justification, and expiry for any accepted advisory.
- Confirm coverage for any private/scoped registry package sources.
- Keep SBOM generation distinct from vulnerability scanning; one does not replace the other.

R0 distribution trust remains IN PROGRESS. This closes the missing Bun-lockfile high/critical advisory scan, not the complete SCA policy or end-to-end package authenticity. PR #7 remains OPEN / DRAFT / NOT MERGED; no signing, publishing, deployment, or Production operation was performed.


## 8.13. Target package component integrity and source provenance gate — implemented, awaiting exact-head CI (2026-11-28)

### Prior exact-head package acceptance

- PR #7 source head `3e7da64e271d2efd3d04da3f0bde5c958be35526` completed Architecture Governance run [46186424906](https://github.com/bijanbijane/Audiocode/actions/runs/46186424906): all 10 jobs SUCCESS.
- Cross-target package build, installer/update tarball SHA-256 and byte-size verification, embedded package-manifest equality, installer syntax checks and target wrapper checks all passed.
- AVAPARDAZ Quality & Release Gates run [46186424917](https://github.com/bijanbijane/Audiocode/actions/runs/46186424917): all 3 jobs SUCCESS, including `bun audit --audit-level=high`.
- The uploaded manifest artifact `avapardaz-target-release-manifests` (artifact ID `15280155392`, SHA-256 `3ea21bf8bee0f5c58d6872c68ea1c00d4d05c98a3e12ca2328062617b68e1d6a`) was downloaded and inspected. It contains manifests for `darwin-arm64`, `darwin-x64` and `win32-x64`; all six installer/update tarballs have nonzero sizes and 64-character SHA-256 values.
- The manifest `gitCommit` value `13daeb186c2c992ff0a35784265be5fbf6515791` is the GitHub pull-request merge commit whose parents are PR #7 head `3e7da64...` and base `4ae7c2f...`; it is not an unexplained source mismatch. The package builder correctly marks these as `LOCAL_UNRELEASED_WORKTREE_BUILD`, not as signed or released packages.

### Gap found during artifact review

The previous CI step verified the outer tarball hashes and equality between the embedded and external package manifests, but it did not recursively verify that every component path recorded in the embedded manifest actually existed with the declared byte size and SHA-256. An internally self-consistent manifest could therefore describe a missing or altered component without that specific verification step detecting it.

### Implementation

- Commit `7de6f0c74bc546f2e75205c0047daffbde238794` updates `.github/workflows/ci-quality-gate.yml`.
- The cross-target verifier now checks the package manifest's source commit against `GITHUB_SHA`, requires a clean worktree and the explicit unreleased build status, and recursively verifies component entries after extraction.
- Present components with hashes must be regular files and match their declared SHA-256; declared sizes are checked when present. Paths are constrained to the extracted package root.
- Entries explicitly represented as absent (`sha256: null`, `sizeBytes: 0`) must actually be absent. Path traversal and unexpected symlink/non-file entries are rejected.
- This does not sign artifacts, establish a production trust root, or authorize release publication.

### Validation and current limitation

- Read-back of the changed workflow confirms the verifier is present in the intended cross-target job.
- A local Node.js 22 synthetic harness passed syntax validation and positive/negative cases for correct file hash/size, tamper detection, unexpected files for absent entries, and path traversal rejection.
- The exact PR head is now `7de6f0c74bc546f2e75205c0047daffbde238794`. GitHub reports PR #7 `mergeable=false`; the PR remains OPEN / DRAFT and has 187 commits ahead / 11 behind its base. No new pull-request workflow run or check-run is currently associated with this commit. The previous green runs on `3e7da64...` do not validate the new verifier.
- No local repository checkout is available; the synthetic harness is not a substitute for running the actual workflow against the three full target packages.

### Next action

Resolve the PR #7 base-branch divergence/conflict through a reviewed integration strategy that does not rewrite shared history without authorization, then obtain fresh Architecture Governance and AVAPARDAZ runs on the exact new head. Keep all release packages unsigned and unpublished until trust-root and owner approvals are completed.


## 8.14. Reject symlink-mediated package-root escapes — implemented, exact-head CI pending (2026-11-29)

### Finding

Review of the 8.13 verifier found that lexical `path.resolve` / `path.relative` containment plus `lstat` on the final component did not reject a regular file reached through a symlinked parent directory that pointed outside the extracted package root. A crafted package tree could therefore make a manifest path appear lexically in-root while its resolved file was external.

### Implementation

- Commit `2d3fbf16ab00faf61d2d54dc272947824db66ed7`: added `scripts/release-package-component-integrity.mjs`.
- Commit `a19f17875f12f098365fd306381c79f37afbf0ac`: added `scripts/release-package-component-integrity.spec.mjs`.
- Commit `d6903a37340357e5a8fc915c88be9a605ed3dae8`: wired the reusable verifier into `.github/workflows/ci-quality-gate.yml` and added a dedicated Node test step before package extraction verification.
- The verifier now checks the real path of each existing component (including parent-directory symlink resolution) against the real package root. For declared-missing entries, it resolves the nearest existing ancestor so a missing leaf under an external symlink cannot bypass containment. Final-component symlinks remain rejected as non-regular files.

### Validation

- Node.js v22.16.0, isolated harness (not a repository checkout): `node --test` — 6/6 PASS.
- Covered: valid regular file with matching SHA-256/size; hash mismatch; parent-directory symlink escape; final-component symlink; lexical traversal; declared-absent optional file and unexpected presence.
- GitHub Actions exact-head validation has not yet been observed. Prior green CI for `3e7da64...` and synthetic harness results do not validate the new commits.
- No local repository checkout or full target-package artifacts were available for a complete end-to-end re-run.

### Remaining gates

- Confirm the new dedicated test step and all three extracted target package manifests pass in fresh Architecture Governance CI on the resulting exact head.
- Confirm AVAPARDAZ Quality Gates on the same head.
- PR #7 remains OPEN / DRAFT / NOT MERGED and GitHub currently reports it as dirty / not mergeable with 189 commits ahead and 11 behind its base. No history rewrite or merge was performed.
- Package signing, production trust-root provisioning, physical Windows/macOS acceptance and Audition 25.x integration remain out of scope for this CI hardening.


### Follow-up hardening and expanded regression coverage

- Commit `0d7e4c918fa7a8fe790fe5f9529686ab71cd7f7c`: tightened lexical containment to distinguish a true parent traversal from a legal filename beginning with two dots.
- Commit `48ea6bf09d9fff9fec82fca1ccdc6f4a8ea124b0`: added a negative test for a declared-missing component beneath a symlinked parent that resolves outside the package root.
- Re-ran the isolated Node.js v22.16.0 harness after these changes: `node --test` — 7/7 PASS, including existing and missing-leaf symlink escape cases.
- The latest branch HEAD after this follow-up is `48ea6bf...`; no GitHub Actions run or check-run has appeared for this head. The new tests are wired into Architecture Governance, but hosted CI acceptance remains pending.


## 8.15. Exact-head CI reconciliation after symlink-safe component verification — 2026-11-29

### Current source state

- PR #7 source branch: `feat/r6-target-specific-release-packaging`.
- Source HEAD before this documentation update: `c8b7f7944181b96e11e5da5af9acbbe3b9288e8e`.
- The verifier implementation, CI test integration, and seven dedicated regression cases are present on that branch. The verifier resolves real paths through parent symlinks, checks the nearest existing ancestor for declared-missing leaves, rejects final-component symlinks, and enforces lexical containment.
- Isolated Node.js v22.16.0 harness result: `node --test` — 7/7 PASS. This is not a full repository test or extracted package acceptance result.

### Hosted CI reconciliation

- The latest completed branch runs observed are Architecture Governance `46186424906` and AVAPARDAZ Quality & Release Gates `46186424917`.
- Both runs executed on commit `3e7da64e271d2efd3d04da3f0bde5c958be35526` at 2026-11-28 20:26Z. Architecture Governance completed 10/10 jobs SUCCESS; AVAPARDAZ completed 3/3 jobs SUCCESS.
- These runs predate the symlink verifier/test integration commits. They do not validate source HEAD `c8b7f794...`.
- Exact-head query for `c8b7f794...`: zero Actions runs, zero check-runs, and zero commit statuses. The branch's latest green CI must not be presented as current-head validation.
- The Architecture Governance workflow includes a dedicated `node --test scripts/release-package-component-integrity.spec.mjs` step before extracted-package checks. The extracted-package loop calls `verifyComponentEntries` for each of `darwin-arm64`, `darwin-x64`, and `win32-x64`.

### PR integration state

- PR #7 remains OPEN / DRAFT / NOT MERGED; GitHub reports `mergeable=false`.
- Compare against `docs/r0-baseline-audit-2026-11-27`: DIVERGED, 196 commits ahead / 11 behind; merge base `4632e84f29221d70bf2a308aefb340ae429f731a`.
- The 11 base-side commits touch only `.github/workflows/avapardaz-quality-gates.yml` and `.github/workflows/ci-quality-gate.yml`; both are also changed on the feature branch. No history rewrite, merge, retarget, or force-push was performed.
- PR #6 remains OPEN / DRAFT / NOT MERGED. `main` remains at `e73394f8e00e477f1de0046e04fd233681610563`.
- No PR review threads or submitted reviews were returned.

### Next gate

A fresh Architecture Governance and AVAPARDAZ Quality Gates run must execute after this update and test the new branch source head. Inspect the dedicated component test step and the component hash/path checks for all three extracted target packages. Until then, hosted validation of the symlink hardening remains PENDING. This documentation update does not claim any CI result.

Production signing, trust-root provisioning, package publishing, deployment, physical Windows/macOS installation, and Adobe Audition 25.x acceptance remain separate open gates.


## 8.16. Manual Architecture Governance dispatch for R6 package verification — 2026-11-29

- Investigation found that AVAPARDAZ Quality & Release Gates already declares `workflow_dispatch`, but Architecture Governance did not. The latter contained four target-specific jobs guarded exclusively by `github.event_name == 'pull_request'`, so a manual dispatch would otherwise skip the native binary, native runtime, model provenance, and cross-target package build/verification jobs.
- Updated `.github/workflows/ci-quality-gate.yml` on the R6 feature branch:
  - Added the `workflow_dispatch` trigger.
  - Extended all four target-specific job guards to accept either the existing PR event for `feat/r6-target-specific-release-packaging` or a manual dispatch whose ref is exactly `refs/heads/feat/r6-target-specific-release-packaging`.
  - Existing PR-trigger behavior is preserved; manual runs on other refs do not execute these target-specific jobs.
- Implementation commit: `80b6baca300dc63db7f2e24ea96670e17038d233` (`ci: enable manual target package validation`).
- Read-back verification confirmed the workflow contains the dispatch trigger and all four updated guards. AVAPARDAZ Quality & Release Gates already has `workflow_dispatch`.
- Exact-head CI query immediately after the implementation commit returned no workflow runs. This change enables a manual trigger; it does not itself execute CI or prove the workflow YAML is accepted by GitHub.
- Remaining validation: dispatch both workflows from the Actions UI using branch `feat/r6-target-specific-release-packaging`; verify the run's checked-out SHA equals the final PR head, and inspect the four target-specific jobs plus all three extracted package component checks. A fresh exact-head run is still required.
- No merge, rebase, force-push, signing, publishing, deployment, or Production operation performed.


## 8.16 Strict SemVer prerelease validation — 2026-11-29

A focused review of the anti-rollback comparator in `src/lifecycle/ProductDeliveryAndUpdateEngine.ts` found that the SemVer parser rejected leading zeroes in core version numbers but did not reject numeric prerelease identifiers with leading zeroes (for example, `1.2.0-01`, `1.2.0-alpha.01`, and `1.2.0-00`). SemVer 2.0.0 forbids leading zeroes in numeric prerelease identifiers. Accepting these malformed identifiers weakens the release-version contract and makes precedence dependent on the comparator's fallback string ordering.

- Fixed the parser to fail closed when any all-numeric prerelease identifier has more than one digit and begins with `0`.
- Added regression cases for the three malformed forms. Each asserts `UPDATE_VERSION_NOT_NEWER` and proves the download callback is not invoked.
- Source commit: `0d1af7b48844b8e80712fb6af9f04e039250fe79`.
- Regression-test commit: `21fc539dc715f3cf20a2bc781f6150f1a7d881a3`.
- The test change is present on the isolated integration branch. No local checkout is available; no local test execution is claimed. Exact-head hosted CI for the resulting branch head must be checked before marking this fix validated.

This is a version-input correctness hardening only. It does not provision a production trust root, sign release packages, or establish end-to-end installer signature verification.


## 8.17 Installer rollback must include model payload state — 2026-11-29

### Finding

Review of `AvapardazProductionInstaller.install` found that its pre-install rollback snapshot and restore/cleanup loops covered `app`, `companion`, `runtime`, and `config`, but omitted the `models` directory. Model installation occurs before CEP activation and the final first-run health check. If a later step fails, the catch path restores the old manifest and other components but could leave a newly installed model payload behind. On a fresh installation that had no prior models directory, the failed transaction could leave model bytes in place even though installation reports rollback. This violates exact pre-install state restoration and can leave unreferenced model data.

### Change

- Added `models` to the rollback snapshot, restore, and fresh-install cleanup component sets.
- Restore now removes each managed target component first, then copies its backup only if that component existed before the transaction. This restores absence as well as presence and avoids retaining newly created components after rollback.
- Added a regression to `src/lifecycle/__tests__/Phase1CH_1CI_InstallerUpdateAndBeta.test.ts`: start from a successful install with model installation skipped, retry with the valid model payload, inject failure after CEP activation, and assert the newly created models directory is removed by rollback.

### Evidence and validation status

- Source commit: `3e652c0ec1e5db4c81a63be99653e48298f9d0c7`.
- Regression-test commit: `b008addfd8cb46cf96aca07ad5540d06598ce17f`.
- Read-back verified all three installer loops include `models`, the restore loop removes the target before optional backup restoration, and the regression assertion is present.
- No local checkout is available; local test execution is NOT RUN. Exact-head hosted CI is required and has not been observed for these commits. Previous CI evidence on older commits is not transferable.
- This change is confined to installer rollback state. It does not provide package signature verification or resolve the Production trust-root/key lifecycle.


## 8.18 Legacy local updater authenticity boundary review — 2026-11-29

### Contract finding

`AvapardazPackageUpdateManager.applyUpdate` in `src/lifecycle/ProductionReleaseAndBetaEngine.ts` accepts `LocalUpdatePackageSpec.expectedSha256` from its caller, computes the package tree SHA-256, and compares the two values before staging/activation. The inspected API does not accept a signature, key identifier, or trusted-key resolver, and this method does not perform Ed25519 verification. This proves byte equality to a caller-supplied digest; it does not authenticate the publisher.

The adjacent `ComponentUpdateOrchestrator.executeSafeUpdate` in `src/lifecycle/ProductDeliveryAndUpdateEngine.ts` has a materially stronger contract: it verifies an Ed25519 signature using constructor-injected trusted public keys before download, then checks the downloaded artifact SHA-256 against the signed manifest.

### Call-graph and reachability review

- Retrieved the complete Git tree for exact branch HEAD `7c7d3557b733fdd21a98b45408344e8b27b8beb9` (1,383 entries; GitHub reported `truncated=false`).
- Read branch versions of `src/main.tsx`, `src/App.tsx`, `src/ui/bootstrap/StudioRootBootstrapper.tsx`, `src/lifecycle/index.ts`, `src/components/LifecycleManagementModal.tsx`, `src/host-bridge/companion/CompanionIpcBridge.ts`, `src/host-bridge/companion/LocalCompanionService.ts`, `src/host-bridge/companion/CompanionWebClient.ts`, `companion/avapardaz-companion.ts`, `backend/src/main.ts`, `backend/src/server.ts`, `backend/src/BackendApplicationFactory.ts`, and the release-installer builder.
- No direct `AvapardazPackageUpdateManager`, `applyUpdate(`, or `ProductionReleaseAndBetaEngine` references were found in those inspected production entrypoint/UI/backend/companion files.
- `src/lifecycle/index.ts` exports `ProductDeliveryAndUpdateEngine` but does not export `ProductionReleaseAndBetaEngine`.
- The release-installer builder contains generated `UPDATE-GUIDE.md` wording describing SHA-256 validation only; this is documentation, not evidence of a runtime call site.
- Existing direct imports/instantiations of the legacy manager were found in `src/lifecycle/__tests__/Phase1CH_1CI_InstallerUpdateAndBeta.test.ts`.

### Reachability conclusion and limitation

No production call site was identified in the branch-specific entrypoints and integration files inspected. However, this is not a repository-wide proof that the class is unreachable: the connected code-search endpoint is default-branch scoped, and the reviewed subset is not a full static import graph across every TypeScript/JavaScript source file. Therefore production reachability remains **NOT PROVEN**; do not label the class dead code or assert that the risk is exploitable in Production.

### Safe documentation correction

- Corrected the class-level description from “signed/checksummed” to “checksum-verified” to avoid claiming publisher-authenticity enforcement that the method does not implement.
- No update behavior, API, trust root, key material, signing configuration, or Production environment was changed.
- No tests were run because no local checkout is mounted; exact-head hosted CI remains unverified for the documentation-only follow-up.

### Decision / next gate

Do not add an arbitrary signature key or silently change the legacy API. Complete a repository-wide branch-aware call-site/import graph (or run a clean authenticated checkout with `rg`/TypeScript project-reference tracing). If the class is proven unused outside tests, deprecate/remove it in a separately reviewed change. If it is reachable from an update entry point, introduce an explicit fail-closed verifier dependency and define trusted-key ownership/rotation before enabling installation. 


## Resume continuation — 2026-11-29 — bounded lifecycle and model-provenance review

### Exact repository and CI snapshot

- Repository branch: `integration/r6-wp08-reconciled-2026-11-29`.
- Exact source HEAD at review start: `af8b5b13bd4274403ef3618015a8e3ebec9a4639`; `main` remained `e73394f8e00e477f1de0046e04fd233681610563`; compare remained 437 ahead / 0 behind.
- Integration HEAD check-runs: 13/13 completed successfully. Quality & Release Gates run `46195968281` and Architecture Governance run `46195968282` completed successfully.
- PR #7 head `290d83103353f9026283cafbd556e2a11006d6b9`: 13/13 exact-head check-runs successful; PR remains OPEN / DRAFT / NOT MERGED / mergeable=false.
- No local checkout was available; local build and tests were not run.

### Additional exact-ref source review

The following lifecycle and installer files were read at the integration ref:

- `src/lifecycle/BrowserPersianModelInstaller.ts`
- `src/lifecycle/CanonicalModelProvenance.ts`
- `src/lifecycle/LocalModelArtifactHttpRouter.ts`
- `src/lifecycle/LocalModelLifecycleManager.ts`
- `src/lifecycle/ModelLifecycleStateMachine.ts`
- `src/lifecycle/ModelRepositoryContracts.ts`
- `src/lifecycle/OpfsModelChunkStorage.ts`
- `src/lifecycle/index.ts`
- `src/project-core/ProjectPackageBinaryArchiver.ts`
- `src/ui/pwa/PWAInstallControls.tsx`

Additional packaging/provisioning files:

- `scripts/provision-release-koochik-model.ts`
- `scripts/provision-release-native-runtime.ts`
- `src/asr-core/NativeReleaseTargets.mjs`
- `src/asr-core/KoochikModelProvenance.mjs`
- `packages/audition-cep-plugin/scripts/package-plugin.mjs`
- `packages/audition-cep-plugin/client/app.js`
- `packages/audition-cep-plugin/jsx/auditionHost.jsx`
- `backend/src/analytics/ModelDeliveryEconomicsAnalyzer.ts`

No direct reference to `AvapardazPackageUpdateManager` or `ProductionReleaseAndBetaEngine` was found in these bounded source reads. This is not a repository-wide reachability proof.

### Separate model-manifest trust contract

- `src/lifecycle/CanonicalModelProvenance.ts` defines `ManifestSignatureVerifier` and `verifyManifestAuthenticity`. The helper validates the manifest and canonical digest; without an injected verifier it returns `SIGNATURE_KEY_UNTRUSTED`. Unsigned catalog entries are explicitly `UNSIGNED_CHECKSUM_ONLY`.
- No direct call to `verifyManifestAuthenticity` was found in the inspected `BrowserPersianModelInstaller.ts`, `LocalModelLifecycleManager.ts`, or `LocalModelArtifactHttpRouter.ts`.
- The model catalog and documentation explicitly disclose unsigned/checksum-only provenance. Do not conflate this separate model-artifact contract with the signed application-update manifest contract, and do not silently change install behavior without an approved trust-root/bootstrap design and an end-to-end acceptance contract.
- The release-provisioning scripts pin upstream artifact byte lengths and SHA-256 values and refuse to overwrite an existing destination whose manifest is absent/unverifiable. These checks protect staged artifact integrity, not publisher identity.

### Owner-approved scope and remaining distribution gates

The existing P0-007 installation/update engineering document explicitly records that:
1. no owner-approved Production Ed25519 public trust root has been provisioned;
2. rotation, revocation and emergency recovery policy are still required;
3. signed-manifest verification is not yet wired end-to-end into actual installer/update artifact acquisition and activation; and
4. release signing key provisioning must remain separate from repository code.

The release acceptance manifest independently records model-publisher signing as BLOCKED. These are explicit repository statements, not assumptions inferred from missing code.

### Tooling constraint recorded

A 45-file exact-ref fetch attempt exceeded the Code Mode tool-call ceiling before any source fetches executed. Smaller groups of 10 file reads succeeded. This is distinct from the earlier oversized blob-fetch rejection. Continue with small bounded groups; do not repeat a 45-call batch.

### Review decision

- No runtime change is justified by this continuation. The model-manifest helper already fails closed when a signed manifest lacks a trusted verifier, while current catalog entries declare checksum-only authenticity. The Production update trust-root owner and end-to-end installer signing path remain unprovisioned/unwired.
- No key, signing configuration, installer behavior, PR, release, Production setting or user data was changed.
- WP09C remains PARTIAL. Full 550-candidate import/call graph, Production reachability, owner-approved trust-root lifecycle and physical Windows/macOS install acceptance remain open.


## Resume continuation — 2026-11-29 — exact CI artifact and installer publication boundary

### Exact-SHA CI completion

- Source HEAD: `6e64151ee1108c99353b2cbedf8d1720604c1a28` on `integration/r6-wp08-reconciled-2026-11-29`.
- Exact-SHA check-runs: 13/13 SUCCESS, zero pending, zero failures.
- Workflow [AVAPARDAZ Quality & Release Gates](https://github.com/bijanbijane/Audiocode/actions/runs/46230786339) completed successfully. Jobs included lint/typecheck/production build, focused VAD/speaker regressions, real ONNX/WASM CPU inference, SHAHAB parity, 30 canonical P0 tests, bundle secret/model-weight checks, CEP hygiene and dependency audit.
- Workflow [Architecture Governance, Reliability & Release Quality Gate](https://github.com/bijanbijane/Audiocode/actions/runs/46230786377) completed successfully. Its cross-target installer job `141246060797` succeeded.

### Installer build output versus uploaded CI artifacts

Exact completed job log for `141246060797` was retrieved after completion. It reports:
- unsigned installer and update packages built for `darwin-arm64`, `darwin-x64` and `win32-x64`;
- all three targets passed tarball/component hash, embedded manifest, installer syntax and source provenance checks;
- upload step is explicitly named `Upload target package manifests (unsigned artifacts remain in the runner workspace)`;
- upload path is only `${RUNNER_TEMP}/avapardaz-release-packages/**/release-artifacts-manifest.json`;
- upload completed with exactly 3 files, 8,043 bytes, artifact ID `15298340163`, retention 3 days. No installer/update tarball was uploaded.

The artifact ZIP `avapardaz-target-release-manifests.zip` was downloaded and inspected. It contains exactly:
- `darwin-arm64/release-artifacts-manifest.json`
- `darwin-x64/release-artifacts-manifest.json`
- `win32-x64/release-artifacts-manifest.json`

Each manifest was inspected locally:
- `gitCommit` exactly matches `6e64151ee1108c99353b2cbedf8d1720604c1a28`;
- `workingTreeDirty=false`, `dirtyFileCount=0`;
- `buildStatus=LOCAL_UNRELEASED_WORKTREE_BUILD`;
- installer and update tarball SHA-256 and byte sizes are present;
- package manifest contains no signing, signature, trusted-key, or authenticity fields;
- each manifest contains absolute ephemeral GitHub runner paths, not a portable package download location.
- Installer tarball sizes are approximately 463–468 MB; update tarball sizes are approximately 463–468 MB. The actual tarballs are not present in the downloaded CI artifact.

### Interpretation and decision

- The CI proves cross-target package construction and integrity checks. It does not provide distributable installer/update payloads, publisher authenticity, a signed release manifest, or end-user update delivery.
- Keeping unsigned packages in ephemeral runner storage is the correct containment boundary while the Production signing trust root and signing ceremony remain unprovisioned. Do not change this workflow to upload or publish unsigned installers.
- The three manifest-only artifacts are useful audit evidence but cannot be treated as downloadable installers or update packages.
- No key was generated, no signing operation was performed, no installer was published, and no Production setting or data was changed.
- The artifact ZIP inspection was performed from the downloaded CI artifact in the working container; the ZIP contained exactly three JSON manifests and no tarballs.

### Next gate

1. Define owner-approved release signing authority, protected key custody/HSM or equivalent, key ID, bootstrap trust anchor, rotation, revocation, emergency recovery and release authorization.
2. Implement signing of package manifests and detached installer/update artifact signatures only after that policy is approved.
3. Upload signed installer/update payloads and signatures as immutable versioned release artifacts only after verification and release approval.
4. Wire the real installer/update acquisition and activation path to a fail-closed trusted signature verifier; keep SHA-256 as integrity verification, never publisher authentication.
5. Add CI assertions that the release candidate cannot be marked distributable unless signatures, trusted key identity, target/version binding and artifact hashes all verify.

WP09C remains PARTIAL. The missing publisher trust root and release-signing ownership are governance blockers; no arbitrary key or silent trust bootstrap is acceptable.

## 2026-11-29 — Mainline exact-push CI reconciliation and recovery-lock recheck

### Exact-main CI evidence

The current mainline documentation commit `6ecb602fda7539af25f94451001228f5b0c60c51` was checked through the raw GitHub Actions API, filtered by exact `head_sha`:

- Architecture Governance, Reliability & Release Quality Gate — run [46239216385](https://github.com/bijanbijane/Audiocode/actions/runs/46239216385): COMPLETED / SUCCESS. The TypeScript, reliability fault-injection, quality-gate and production-build job passed. Four conditional jobs were SKIPPED on this documentation-only push: cross-target installer package build, native binary verification, native Sherpa runtime provisioning, and Koochik model provenance/license verification.
- AVAPARDAZ Quality & Release Gates — run [46239216393](https://github.com/bijanbijane/Audiocode/actions/runs/46239216393): COMPLETED / SUCCESS. Level 1 lint/typecheck/build, Levels 2–4 test suites, and Level 5 CEP packaging/supply-chain audit passed.
- Exact SHA check-runs: 8 total; 4 SUCCESS and 4 SKIPPED. No FAILED or IN_PROGRESS checks. The four skipped Architecture jobs are not platform/package acceptance evidence.

This corrects the earlier convenience-wrapper limitation: `fetch_commit_workflow_runs` is PR-trigger-only, but the raw Actions API `actions/runs?head_sha=...` and commit `check-runs` endpoints expose push runs. Use exact `head_sha`, event, terminal conclusion, and per-job results for future CI claims.

### Recovery-lock source recheck

Re-read `AvapardazPackageUpdateManager.withOperationLock` and its lifecycle regression on exact `main`:

- The primary operation lock has PID, hostname, acquisition timestamp and random ownership token; only a provably dead same-host owner can be reclaimed.
- The secondary `.update-operation-lock.recovery` lock is acquired by atomic directory creation but has no owner lease. A process crash while holding it leaves a persistent lock and causes future recovery attempts to fail closed with `UPDATE_OPERATION_LOCKED`.
- Existing regression coverage exercises a live primary owner, dead primary PID reclamation and a competing manager; it does not simulate a crash while holding the secondary recovery lock.
- Do not delete an unknown recovery lock automatically. Reclaiming it safely requires a concurrency-safe ownership protocol; a naive PID check + rename has a check/rename race and can steal a newly acquired recovery lease.

Disposition: this is a confirmed recovery-availability limitation, not a confirmed data-corruption defect. No runtime patch was made because no verified local checkout/test environment was available to validate a lock-protocol change. A clone attempt of the public official repository failed before checkout with DNS resolution error `Could not resolve host: github.com`; no local files or branches were created. Preserve fail-closed behavior until a race-safe protocol and process-kill regression can be tested.

### Scope and status

- No Production trust root, signing key, release artifact, or Production setting was changed.
- R6-WP09C remains PARTIAL: owner-approved trust-root/key lifecycle and publisher-authenticated installer/update activation remain open.
- Mainline CI above validates commit `6ecb602` only. It must not be inherited by later commits.
- Local tests/build and physical Windows/macOS + Adobe Audition acceptance remain NOT RUN.
