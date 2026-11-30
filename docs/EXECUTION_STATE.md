# AudioCode Execution State

## Current authoritative reconciliation — 2026-11-30 (GitHub main-only resume)

This section supersedes the 2026-11-29 reconciliation and historical statements below. The code/CI base SHA for this record is `8a9c6c5f06ff7e1f21e55be11fd473e0e88d0adc`; this documentation-only update is committed after that reviewed base.

- **Repository and branch:** official repository `bijanbijane/Audiocode`; development and direct commits are restricted to GitHub `main`. No Remote Desktop Commander, local Terminal, local checkout, worktree, feature branch, or PR was used/created in this execution.
- **Selected work package:** R6-WP08 — make cross-target release qualification executable from main. This is continuation of existing R6 scope, not authorization to start a new roadmap phase. Master Roadmap remains Planned.
- **Implementation commits:** `ccde119` narrowed workflow triggers but its run `46439299275` still skipped all release jobs; `413b67b` introduced full-history diff-based scope detection; `b11929b` added fail-closed handling for missing/zero before SHA, full-range diff, rename/non-ASCII handling, broad non-documentation path coverage, timeouts/logging, main-only job guards, and package dependencies on core quality plus binary verification; `8a9c6c5` moved the same parser fixture test onto the existing Apple Silicon runtime job after a duplicate macOS-15 binary runner remained queued in two consecutive runs. No tests/assertions were removed.
- **Workflow behavior:** push and PR triggers are restricted to main. Release qualification runs only on main push or main workflow_dispatch. The scope job skips full-history checkout on PRs, logs non-main dispatches as notices, and fails closed (runs qualification) if the before SHA is zero or unavailable. It diffs the full before-to-current range with `--no-renames` and `core.quotePath=false`; every non-documentation change triggers qualification, while docs-only changes skip the expensive target jobs. The package build waits for the core reliability gate, native binary matrix, all native runtime targets, and model provenance.
- **Exact-SHA evidence on base `b11929b`:** AVAPARDAZ run `46440941335` completed SUCCESS across Levels 1–5. Architecture run `46440941244` completed core quality, scope, Koochik provenance, all three native runtime jobs, and Linux/Windows/macOS Intel binary parser tests successfully; the duplicate macOS-15 binary parser job remained queued, so the package build did not start.
- **Latest exact-SHA evidence on `8a9c6c5`:** Architecture run `46441783491` completed SUCCESS; all 10 jobs passed, including scope, core reliability, Koochik provenance, three native runtimes, binary parser fixtures on Linux/Windows/macOS Intel and the Apple Silicon runtime host, and cross-target package build. Package job `141932122033` built installer and update tarballs for `darwin-arm64` (444.51 MiB each), `darwin-x64` (446.05 MiB each), and `win32-x64` (442.01 MiB each). Component integrity tests: 7 passed, 0 failed. For all three targets, tarball size/SHA-256, embedded manifest equality, component hashes/paths, installer script syntax, platform wrapper, and source provenance checks passed. Manifest artifact `avapardaz-target-release-manifests` ID `15391290915` (7,966 bytes) uploaded. Only manifests were uploaded; unsigned tarballs remained in the ephemeral runner workspace. AVAPARDAZ run `46441783322` completed SUCCESS across all three levels.
- **Manifest artifact inspection:** downloaded artifact `15391290915` (`avapardaz-target-release-manifests`, 7,966 bytes), computed ZIP SHA-256 `fc082632df684d4ab0c8d331e2e254bb4fee5392f55949adfdc1005865c1121b`, and parsed exactly three JSON manifests. Each reports package version `2.0.0-beta.1`, next update version `2.0.0-beta.2` (the packager's explicit `NEXT_UPDATE_VERSION`), source commit `8a9c6c5f06ff7e1f21e55be11fd473e0e88d0adc`, `workingTreeDirty=false`, `dirtyFileCount=0`, and `buildStatus=LOCAL_UNRELEASED_WORKTREE_BUILD`. All three pin Koochik revision `158e40e9ccf166c3655b7f4cd2abbfc7bbc87f7a`, Apache-2.0, ONNX SHA-256 `6a564b5541920ce1c37bbc91d22e4b3a6838648b9b327eb88997e8db1f90950d`, and tokens SHA-256 `8e192963f6e666dfa5721e5cbd4710bc1ef592460a45f08cefc94b2db16a6954`.

  | Target | Installer bytes / SHA-256 | Update bytes / SHA-256 |
  |---|---|---|
  | `darwin-arm64` | 466101527 / `7477204128d5204cdd3adf1c74df2747f458aebf4ab8a52815cf585fd9ce0ea8` | 466101577 / `faa9670f32fe9c71ceb9e92fcbb0ce309f4f068fbc07d3e97d8590a546ecb8f9` |
  | `darwin-x64` | 467718831 / `70b396af2fdc3f9f002e1b7d24cba1539541a41cff4ce7cd1d2627ced84c201d` | 467718618 / `9459947cbd1f5c12562c3018b8b66c44bf10b84d35208e4f0f30e55c86ab03d5` |
  | `win32-x64` | 463484151 / `5cd26bb570a9d37ee472f77003ffd67bb03c98bf8ce36437d0632812e91719ad` | 463485692 / `7d99fcbf4c16a8a39f202f44993305c9ad17626afc6cd1fddcc11a5d769be006` |
- **Docs-only scope validation:** documentation-only main commit `0280be795c21d3534794cefc7ef1e37dfaa258fc` triggered Architecture run `46442320850`; scope and core jobs SUCCESS, release-only jobs correctly SKIPPED. Companion AVAPARDAZ run `46442320855` completed SUCCESS across all three levels.
- **Independent review:** read-only review of `413b67b` found four important workflow issues and no critical issue; those findings were corrected in `b11929b`. A second independent review request for `b11929b` could not start because the review service reported insufficient CPU; the `8a9c6c5` diff was manually reviewed and is limited to moving the unchanged parser test from a duplicate macOS-15 matrix job into the darwin-arm64 runtime job.
- **Validation boundaries:** GitHub-hosted CI is the only test execution in this session. No local lint/test/build was run. Physical Adobe Audition 25.x installation and user-host acceptance remain NOT RUN. No package signing, trust-root provisioning, public release publication, Cloudflare/D1 mutation, staging deployment, Production deployment, DNS/domain change, or user-data operation occurred. The CI package workflow uploads only target manifests; unsigned installer/update tarballs remain in the ephemeral runner workspace.
- **PR state:** no open PRs. PR #9 and #8 are merged; PR #10 and #7 are closed without merge. No new PR was opened.
- **Status:** R6-WP08 automated CI qualification COMPLETED on exact SHA `8a9c6c5`. Overall R6 remains IN PROGRESS: physical Adobe Audition host acceptance is NOT RUN, and R6-WP09C / FR-035 remains PARTIAL/BLOCKED on its separate trust-policy and cross-platform updater-lock acceptance. R6-WP09C / FR-035 remains PARTIAL and is not closed by this CI work.

**Next action:** begin the next owner-approved, GitHub-main-only R6 work package. Reconcile FR-035 against actual remote-main source before implementation; do not treat earlier local-only updater-lock commits as part of GitHub main. Keep WP09C signing/Production activation blocked until the owner supplies the trust-root and key-custody policy. Do not promote this work package to COMPLETED until all exact-SHA jobs pass.


**Updated:** 2026-11-30  
**Repository:** `bijanbijane/Audiocode` (public)  
**Roadmap:** `AVP-COMPLETION-ROADMAP-1.0` — Notion Master Roadmap `آواپرداز — نقشه راه جامع تکمیل پروژه (Post-PHASE-15)`; existing R6 work remains tracked by accepted engineering records.  
**Scope:** Adobe Audition CEP + Native Companion + shared Core; Internal Release; macOS + Windows.

## Previous authoritative reconciliation — 2026-11-29 (superseded by 2026-11-30)

This section supersedes stale branch, PR, and HEAD statements in the historical snapshot below. Historical evidence is retained for traceability and must not be treated as current state.

- Official repository is public: `bijanbijane/Audiocode`; default branch and only authorized development branch: `main`.
- R0/R6/WP08 consolidation commit on `main`: `c3b778b68c280b51c7417e9ae27de1fd5cfbed27` (`feat(integration): consolidate R0 and R6 into main`). State-document reconciliation commits: `79197820f1c43abb18d24df69c9b420961ad0785` and `b1f61935f66cb0265e5f15427eb6003015614b5d`. Use live Git history for the current `main` HEAD; this record avoids pinning its own commit SHA.
- PR #6 was merged at 2026-11-29 07:04:25 UTC (merge commit `29ca22bc306ace6e4ca4babc504181c321be84bb`). PR #7 was closed without merge at 07:04:53 UTC; its changes must not be treated as a merged PR. The consolidation commit is the current mainline evidence for the R0/R6/WP08 content.
- GitHub branch discovery returned `main` and an existing `integration/audiocode-main-consolidation-2026-11-29` ref. No new branch was created and no non-main branch was used for development. Continue only on `main`.
- Exact-head CI for the state-document commits has not been independently re-fetched: the combined-status endpoint returned no status entries, and the available workflow-run wrapper does not enumerate push-triggered runs. The parent `c3b778b` commit message states that PR-specific workflows and exact-head push validation passed; treat that as parent-commit metadata, not evidence for later documentation commits.
- R6-WP09C remains **PARTIAL / BLOCKED on owner-controlled trust policy**: no owner-approved Production Ed25519 trust root, key custody, bootstrap, rotation, revocation, or emergency-recovery policy is recorded; signed package generation and end-to-end installer/update signature verification remain incomplete. Unsigned installer/update tarballs remain confined to ephemeral CI runners; do not publish them.
- The signed update orchestrator verifies Ed25519 manifests against constructor-injected trusted public keys and fails closed when the trust root is absent. The legacy `AvapardazPackageUpdateManager` path still has only caller-supplied SHA-256 integrity checking; repository-wide production reachability is not proven. Do not invent a trust key or retrofit a verifier without the approved trust-root owner and complete call graph.
- ADR-027 approves the internal target matrix: Windows 11 x64, macOS 14/15 Apple Silicon, and macOS 14/15 Intel, each with Adobe Audition 25.x. Physical installation and live Audition acceptance remain NOT RUN.
- No local checkout or working tree is available in this session. Local tests/build/lint are NOT RUN. GitHub API source reads are not a local test substitute.

## Historical repository reference — superseded by current reconciliation above

- Default branch: `main`
- Historical main baseline before consolidation: `e73394f8e00e477f1de0046e04fd233681610563`
- Historical working branch used before the main-only rule: `docs/r0-baseline-audit-2026-11-27`
- Previously validated implementation HEAD: `bc8dfc2d1ae568528f39010c8c0a41cd35506606`.
- Latest fully validated code HEAD: `1eab866d127651d5bea1630a98380358a5b66320` (all four workflows passed: Architecture/Reliability `46123690079`, AVAPARDAZ Quality Gates `46123690043`, Web/API containers `46123690110`, Platform API `46123690045`). The PR branch has documentation-only updates after this code head; no later source-code changes are included.
- Follow-up regression-test HEAD: `5367356fc6f4efdfcee15091c7ac8da3a55d8537`; All four workflows passed: AVAPARDAZ Levels 1–5 (`46116543390`), Platform API (`46116543388`), separated Web/API container build (`46116543398`), and Architecture/Reliability (`46116543436`).
- Historical PR #6 — R0 baseline and Audition CEP ASR boundary: now merged (see current reconciliation above).
- Historical PR metadata snapshot: 45 changed files before later updates and merge.
- Historical implementation was prepared on the PR branch through GitHub. No local checkout is available in the current session.

## Roadmap status

R0 — Baseline, scope and dual-platform release gates: **IN PROGRESS**. CI baseline is now executable and passing at the validated head; the phase remains open because owner decisions and live-host acceptance are outstanding. No release gate is promoted to VERIFIED or DONE by this record.

| Task | Priority | Status | Evidence / remaining acceptance |
|---|---:|---|---|
| R0-BASE-01 — Record repository baseline and reconcile approved delivery scope | P0 | IMPLEMENTED | Initial audit: `docs/AVAPARDAZ/R0-BASELINE-AUDIT-2026-11-27.md`; approved scope is mirrored in the delivery roadmap. R0 exit criteria remain open. |
| R0-CI-02 — Establish executable CI baseline | P0 | PASS — latest code head `1eab866` | All four workflows passed on `1eab866d127651d5bea1630a98380358a5b66320`: AVAPARDAZ Quality Gates (`46123690043`), Standalone Platform API (`46123690045`), Web/API container build (`46123690110`), and Architecture/Reliability (`46123690079`). |
| R0-SEC-08 — Enforce session ownership for Companion jobs | P0 | IMPLEMENTED / TESTED (active service + dormant router) | The active `LocalCompanionService` requires explicit owners for every job and per-resource transfer/upload operation; active/closed transfer lifecycle metadata is owner-scoped. The dormant backend router now propagates authenticated owner identity through submit/status/reconnect/list/cancel; `ProcessingJobManager` namespaces idempotency by owner and filters every accessor. Its Host/Origin checks also reject cross-site Fetch Metadata and sandboxed `Origin: null` requests. Vitest regression specs cover owner isolation, same-key idempotency, list, status, reconnect, cancel and null/untrusted Origin. All four workflows passed on code head `1eab866d127651d5bea1630a98380358a5b66320`; Architecture Vitest 25 files / 105 tests, including router 4/4, manager 2/2 and installer portability 1/1; Unit/Reliability 283/283; AVP P0 40/40. |
| R0-IPC-03 — Version and isolate the Audition CEP transcript boundary | P1 | IMPLEMENTED / TESTED | CEP DTO, mapper, independent schema negotiation, execution-mode-specific result serialization and HTTP integration coverage passed in the quality suite. |
| R0-CONSUMER-04 — Complete repository-wide IPC consumer inventory | P1 | DONE — repository-local non-test TS/JS inventory | All 541 non-test TS/JS files in the recursive repository tree were fetched and scanned for Companion client/bridge identifiers, IPC commands, handshake/route literals, and versioned DTO types. The active runtime callers are classified: CEP panel `packages/audition-cep-plugin/client/app.js`; two Web Studio construction sites in `src/App.tsx`; and read-only `CompanionDiagnostics`. `src/backend-api/AvapardazBackendRouter.ts` contains a second exported `/companion/handshake` + `/companion/ipc` dispatcher, but the active root `server.ts` mounts `LocalCompanionService` and does not import that alternate router; the alternate router has nevertheless been hardened with Host/Origin/Fetch-Metadata checks and owner-scoped job/idempotency operations. No additional runtime IPC clients or dispatchers were found in the remaining 339 source files. DTO consumers are also classified: CEP persists and edits `segments[].text` in `avp_cep_draft_segments_v1`; `src/utils/transcriptDisplay.ts` consumes `CompanionTranscriptionSegment.words` and falls back to `text` / `startSec` / `endSec`; `LocalCompanionService` passes CEP export segments to the shared `subtitleExporter` contract; `realTimeFactor` and `dominantLanguage` remain consumed by the CEP result UI. `TranscriptPanel` and `WorkflowStageBar` use only `CompanionHealthResponse` types. Keep the legacy `text` alias and timing/language/word fields until persisted draft migration is explicitly versioned. Scope excludes tests, generated artifacts, non-TS/JS files, and consumers outside this repository; this does not close platform or live-host acceptance gates. |
| R0-PLATFORM-05 — Approve exact Audition / OS / hardware / audio-format matrix | P1 | BLOCKED — owner matrix + platform support gap | Exact Audition builds, OS builds, CPU architectures, minimum hardware and audio formats are not owner-approved. The release engine currently declares only `darwin-arm64` and `linux-x64`; Windows and macOS Intel are absent. CEP manifest still declares broad Audition `[22.0,99.9]`. See `R0-DISTRIBUTION-TRUST-AUDIT-2026-11-28.md`. |
| R0-HOST-06 — Verify live Audition workflow on macOS and Windows | P0 | BLOCKED | Physical or authorized test hosts and live-host evidence are unavailable in this repository-only session. |
| R0-DIST-07 — Decide internal installation and trust model | P1 | BLOCKED — owner decisions + implementation gaps | Audit: `docs/AVAPARDAZ/R0-DISTRIBUTION-TRUST-AUDIT-2026-11-28.md`. Release engine supports `darwin-arm64` and `linux-x64`, not the approved Windows target; the full installer does not register the CEP extension or start Companion; the CEP package is unsigned/unnotarized; update authenticity trusts a caller-supplied signature-status enum and optional signature requirement. Owner decisions are required for the exact platform matrix, signing/trust policy, Companion startup, Node runtime bundling, and update mode before completing the installer path. |

## IPC consumer inventory (targeted review)

- **CEP client:** `packages/audition-cep-plugin/client/app.js` owns the persistent CEP client identity and calls job submit/status/reconnect/cancel plus audio transfer/upload and capability actions.
- **Web Studio callers:** `src/App.tsx` has two separate workflow call sites that each instantiate `CompanionWebClient` and inject it into `NativeCompanionAsrRuntimeAdapter`. The client implements the `NativeCompanionTransport` port, holds a secure random 256-bit identity for its object lifetime, and calls job submit/status/cancel, transfer/upload, and capability actions. This identity is not persisted across page reloads; this Web Studio integration is post-V1 and is not an Audition V1 acceptance dependency.
- **Diagnostics probe:** `src/host-bridge/companion/CompanionDiagnostics.ts` performs a handshake and read-only `CAPABILITY_LIST` request only. It intentionally has no persistent client identity and receives session-scoped fallback ownership; it does not access jobs or audio resources.
- **Transcript display and export consumers:** `src/utils/transcriptDisplay.ts` imports `CompanionTranscriptionSegment` as a type only. Its `buildCompanionTranscriptTokens` helper consumes `words` when available and otherwise splits compatibility `text` and estimates timing from `startSec` / `endSec`; it is not an IPC caller. The shared `subtitleExporter` consumes the same generic transcript shape (`text`, start/end, language, timestamp granularity, words) through the CEP `EXPORT_TRANSCRIPT` capability. Both are downstream dependencies; retain the legacy fields until persisted-draft migration is explicitly versioned.
- **Active server boundary:** root `server.ts` mounts `LocalCompanionService.createExpressRouter()` at `/api/v2/companion` only in local mode; `companion/avapardaz-companion.ts` mounts the standalone daemon router. `CompanionIpcBridge` authenticates and resolves owner identity. `NativeCompanionAsrRuntimeAdapter` consumes the `NativeCompanionTransport` interface and does not add another IPC implementation. `CompanionConnectionDiagnostic` is a UI wrapper around the read-only diagnostics probe. Mobile companion workspace files reviewed do not issue Companion IPC calls.
- **Dormant alternate dispatcher:** `src/backend-api/AvapardazBackendRouter.ts` also defines `/companion/handshake` and `/companion/ipc`, backed by `ProcessingJobManager`, but the active root `server.ts` does not import or mount this router. The alternate router originally ignored `auth.ownerId` for job submit/status/cancel and its generic job manager deduplicated solely by `idempotency_key`; that would have permitted cross-owner job access/deduplication if the router were mounted. It now passes the authenticated owner through, filters `JOB_LIST`, supports owner-scoped `JOB_RECONNECT`, and the manager isolates idempotency and get/list/cancel by owner. Its Companion endpoints enforce loopback Host and approved Origin checks, including `Sec-Fetch-Site: cross-site` and sandboxed `Origin: null` rejection. The generic REST `/jobs` namespace remains separate and only sees unowned jobs.
- **Direct resource API audit:** `CompanionAudioTransferManager` requires an explicit matching owner for init, append, finalize, source acquisition, legacy finalized-transfer consumption, abort, and active/closed lifecycle metadata. Its ownerless public methods are aggregate inspection or global maintenance (`getActiveSessionCount`, memory/staging counters, expiry sweep, startup orphan cleanup, and `cleanupAll`); these are not routed as per-transfer IPC operations. `LocalCompanionService` similarly requires owner identity for job submit/get/list/cancel and staged-upload init/append/abort. The reviewed IPC dispatcher passes the authenticated session owner into every resource operation. Global model/runtime actions are authenticated capability operations, not per-owner resource reads.
- **Additional classification:** `CompanionLifecycleManager` manages daemon lifecycle/locking and does not issue IPC requests. `AuditionHostAdapter` and `AdobeAuditionHostAdapter` describe host integration/capability behavior but do not implement another Companion IPC client. `CompanionConnectionDiagnostic` is only the UI wrapper for the diagnostics probe. The mobile Companion workspace files reviewed do not issue Companion IPC calls. `TranscriptPanel` and `WorkflowStageBar` reference `CompanionHealthResponse` as a type and expose presentation/callback props; they do not send IPC requests.
- **Inventory scope and limitations:** GitHub code search is not indexed, so the inventory used the recursive Git tree and direct blob scanning. All 541 non-test TS/JS files were checked: 202 high-relevance files were reviewed with detailed callsite/field patterns; the remaining 339 were scanned for exact client, bridge, route, command, and DTO markers. False positives were classified: `AudioApiSecurityGuard` imports only the shared loopback-address predicate; `scripts/audit-express-route-ownership.mjs` only classifies `/api/v2/companion`; `JOB_CANCELLED` matches in ASR engines are cancellation error codes, not IPC commands. Tests, generated artifacts, non-TS/JS sources, and external consumers are outside this repository-local runtime inventory. R0-CONSUMER-04 is closed for the repository-local non-test TS/JS surface; legacy response fields remain until migration.

## Latest implemented changes

- Companion session ownership and reconnect: a random 256-bit `client_instance_id` is stored in CEP `localStorage` and held for the lifetime of a Web client. The IPC bridge derives a host-scoped owner from this capability, so re-handshaking no longer strands in-memory jobs when the panel reloads or the short-lived session renews. Distinct client identities remain isolated even for the same host. Reviewed HTTP routes pass the authenticated owner to status, reconnect, list, cancel, staged-upload and transfer operations. Job accessors require an explicit owner; integration tests poll completion through authenticated IPC rather than bypassing the ownership boundary. CEP and Web IPC nonce fallbacks use cryptographic randomness rather than `Math.random`.
- Companion resource ownership hardening: every active `LocalCompanionService` `JOB_SUBMIT` requires a non-empty explicit owner, removing the shared `local-default` fallback even for local-file and inline-Base64 jobs. Audio transfer init and chunk request DTOs require `ownerId`; the manager rejects missing/blank or foreign owners for initialization, chunk append, finalize, source acquisition, legacy consume, abort, lifecycle-state inspection, and closed-history inspection. Internal audio-source callbacks retain the authenticated owner when reading lifecycle metadata. Staged upload init/chunk/abort APIs require explicit owner identity; internal shutdown/overflow cleanup uses a separate private cleanup path. Regression coverage covers ownerless job submission and foreign-owner denial for active and closed transfer metadata. The CI-included lifecycle metadata test passed in AVAPARDAZ run `46119227741` (subtest 18; P0 suite 40/40).
- Legacy backend router hardening: `ProcessingJobManager` stores owner identity internally, namespaces idempotency by `(ownerId, idempotency_key)`, and owner-filters job lookup/list/cancel. Unscoped REST job endpoints can only access unowned jobs; health reporting uses a separate total tracked-job count. The dormant `AvapardazBackendRouter` now rejects unapproved Host/Origin headers, requires the authenticated owner, passes that owner to submit/status/reconnect/cancel, and exposes owner-filtered `JOB_LIST`. It rejects cross-site Fetch Metadata and sandboxed null-Origin browser requests. Vitest specs (`ProcessingJobManager.spec.ts` and `AvapardazBackendRouter.spec.ts`) passed: 2 manager tests and 4 router integration tests, including separate regressions for trusted-Origin + cross-site Fetch Metadata and sandboxed null-Origin requests.
- Distribution/trust audit: the current release code does not yet provide a verified dual-platform install path. `ProductionReleaseAndBetaEngine` supports `darwin-arm64` and `linux-x64`, not Windows; the full package installer copies CEP files under its own install root without registering them with Adobe or starting Companion; the CEP package is unsigned/unnotarized; and the update engine does not perform signature verification itself. The generated install script's Windows file-URL path resolution was corrected with `fileURLToPath` (commit `a188667`), and its misleading self-contained header was corrected to state Node.js 20+ (commit `1eab866`); the regression spec passed 1/1 in CI. See `R0-DISTRIBUTION-TRUST-AUDIT-2026-11-28.md`. No installer was executed and no signing credentials were used.
- Audition CEP boundary: versioned transcript DTO and mapper; independent ASR/CEP schema negotiation; Audition and Web Companion job-result serialization remain execution-mode-specific.
- **Legacy transcript field dependency review:** the CEP panel still consumes `segments[].text`, `startSec`, `endSec`, `language`, `timestampGranularity`, and `words`, plus top-level `realTimeFactor` and `dominantLanguage`. Direct inspection of `packages/audition-cep-plugin/client/app.js` confirms `segments` are copied from `job.result.segments`, persisted as `avp_cep_draft_segments_v1` in `localStorage`, restored on panel startup, and subsequently edited, split, merged, searched, copied, and exported through `s.text`. Therefore `text` is a persisted-draft compatibility dependency, not merely a transient display alias. `CepTranscriptDto` intentionally retains `text` while adding `rawText` and `normalizedText`; the canonical native result keeps `normalizedByProfile`. The Web client retains the native result contract. Do not remove the alias or alter either execution-mode DTO until persisted CEP drafts have an explicit versioned migration and downstream consumers are verified.
- Enterprise export isolation: artifact exports fail closed when tenant provenance is missing or mismatched; regression tests cover both cross-tenant and unowned artifacts.
- Invoice authorization: invoice routes are registered and included in authenticated-user route protection; ownership mismatch returns an explicit denial.
- FFmpeg input security: all non-file URI schemes and UNC shares are rejected; allowed-root checks canonicalize symlinks and pass the canonical target path to FFmpeg.
- Live ASR quota protection: per-key in-process concurrent-session reservations enforce a five-second minimum per active session and release reservations when sessions close. This is not a distributed reservation across multiple backend processes.
- Rate limiter: active buckets are never evicted to admit new keys; when capacity is exhausted, new keys fail closed until capacity expires.
- Telemetry: model-delivery event types and fields are validated before database insertion.
- Admin secret verification: constant-time comparison helper is restored and used for enterprise-key issuance.
- Test fixtures now use valid device fingerprint hashes, pinned PostgreSQL connections, advisory unlock results, and the negotiated Audition ASR/CEP versions.

## Validation evidence

Latest validated code head: `1eab866d127651d5bea1630a98380358a5b66320`; all four workflows passed after dormant-router owner-isolation and installer portability corrections. Architecture Vitest reported 25 files / 105 tests passed (router 4/4, manager 2/2, installer spec 1/1); Unit/Reliability reported 283 passed / 0 failed; E2E quality gates reported 32 passed; AVAPARDAZ P0 reported 40 passed; container and Platform API workflows also passed.

| Check | Result | Evidence |
|---|---|---|
| Architecture Governance, Reliability & Release Quality Gate | PASS — code head `1eab866` | Run `46123690079`; TypeScript compilation, 25 Vitest files / 105 tests, Unit/Reliability/Fault-Injection (283 passed / 0 failed), E2E quality gates (32 passed), production bundle and release manifest completed successfully. |
| Unit / Reliability / Fault-Injection | PASS | 283 tests passed; 0 failed; run job `140913487225`. |
| Vitest integration and quality suites | PASS — code head `1eab866` | Run job `140913487225`; 25 test files and 105 tests passed. Dormant-router tests: 4/4; ProcessingJobManager owner-isolation tests: 2/2; installer portability/runtime requirement spec: 1/1. |
| AVAPARDAZ Quality & Release Gates, Levels 1–5 | PASS — code head `1eab866` | Run `46123690043`; Levels 1, 2–4 and 5 all passed. Real WeSpeaker, Silero VAD and SHAHAB Zipformer ONNX/WASM inference, canonical P0 suite (40 passed / 0 failed), bundle secret/model scan, and CEP packaging/security checks completed. |
| Standalone Platform API Readiness | PASS — code head `1eab866` | Run `46123690045` completed successfully, including typecheck, tests and image build. |
| Web/API container build | PASS — code head `1eab866` | Run `46123690110` completed successfully; independent web and API images built and route/client contract checks passed. |
| TypeScript compilation / zero circular dependencies / SBOM | PASS — code head `1eab866` | Architecture workflow `46123690079`; all selected checks completed successfully. |
| Live Audition host tests | BLOCKED | No authorized live macOS and Windows hosts; CI packaging is not equivalent to live-host acceptance. |
| Latest Companion owner-boundary validation | PASS — code head `1eab866` | All four workflows passed: Architecture/Reliability `46123690079`, AVAPARDAZ `46123690043`, Web/API containers `46123690110`, Platform API `46123690045`. AVP P0: 40/40; Architecture Unit/Reliability: 283/283; Vitest: 25 files / 105 tests. Dormant-router owner-isolation tests passed (manager 2/2; router 4/4). |
| Dormant backend IPC owner-isolation tests | PASS — code head `1eab866` | Vitest specs in `src/backend-api/AvapardazBackendRouter.spec.ts` and `src/processing-engine/capabilities/ProcessingJobManager.spec.ts` passed in Architecture job `140913487225`: router 4/4, manager 2/2. Coverage includes owner-scoped idempotency, lookup, listing, status, reconnect, cancellation, untrusted Origin, trusted-Origin + cross-site Fetch Metadata, and sandboxed null-Origin rejection. |

Non-blocking observations from the production build:
- Vite reports one or more minified chunks above 500 kB; consider code splitting after profiling and without weakening the current release gate.
- Node emits a `punycode` deprecation warning through a dependency/action path; no build failure resulted.

## Open blockers and risks

1. Live Audition workflow acceptance on both macOS and Windows remains unverified.
2. Exact Audition host versions, OS builds, hardware minimums and audio-format support matrix require owner approval.
3. Internal installation, signing/trust and update policy is BLOCKED by the concrete gaps in `R0-DISTRIBUTION-TRUST-AUDIT-2026-11-28.md`; owner decisions are required before implementation can be completed.
4. Repository-local IPC consumer inventory is complete for all 541 non-test TS/JS files. The alternate backend dispatcher is dormant in the active entrypoint and has been hardened; its regression specs passed on code head `1eab866`. Retain legacy DTO compatibility because CEP localStorage drafts, transcript display helpers, and shared export code still consume `text` and timing fields. The CEP client-instance ID remains a bearer-like local capability stored in CEP localStorage; it must not be logged or exposed to untrusted same-origin scripts. Companion jobs remain in-memory and reconnect does not survive a Companion process restart.
5. WebSocket session reservations are in-process only; they do not coordinate quota reservations across multiple backend replicas. Server-side ASR remains disabled by default in V1.
6. Word-level Persian timing remains gated by independent human-gold alignment evidence; do not enable automatic edits based on unverified word boundaries.
7. Large Vite chunks and the dependency deprecation warning are non-blocking technical debt, not release acceptance evidence.

## Next execution order

1. Obtain owner approval for the exact Audition / macOS / Windows / hardware / audio-format compatibility matrix; keep the gate BLOCKED until recorded.
2. Complete the internal installation, trust, signing and update-policy decision packet; distinguish existing packaging evidence from policy choices that require owner approval.
3. Execute live Audition acceptance on both macOS and Windows when authorized hosts are available.
4. Preserve legacy transcript compatibility until persisted CEP draft migration is versioned and tested; assess Vite chunk splitting and dependency deprecation separately from release-critical work.

## Safety and release state

- Historical snapshot before the 2026-11-29 consolidation: PR #6 was an unmerged draft and `main` was unchanged. This statement is superseded by the current authoritative reconciliation at the top of this document.
- No production deployment, live service modification, destructive data operation, or database migration was performed.
- CI success is evidence for the tested PR head only; it does not promote R0 or any release gate to VERIFIED or DONE.


## Current verification addendum — 2026-11-29

- Latest observed main commit before this addendum: `ed3901ab73d652f5865a6ad6f3527737e984cbb3` (R0 distribution audit CI/recovery evidence update); use live Git history for the current HEAD.
- Exact-main push CI on parent `6ecb602fda7539af25f94451001228f5b0c60c51` is now independently verified through raw GitHub Actions and check-runs APIs:
  - Architecture Governance run [46239216385](https://github.com/bijanbijane/Audiocode/actions/runs/46239216385): SUCCESS; core TypeScript/reliability/quality/build job passed. Four conditional jobs (cross-target installer, native binary, Sherpa runtime, Koochik provenance) were SKIPPED on this documentation-only push.
  - AVAPARDAZ Quality & Release Gates run [46239216393](https://github.com/bijanbijane/Audiocode/actions/runs/46239216393): SUCCESS; Level 1 lint/typecheck/build, Levels 2–4 suites, and Level 5 CEP/supply-chain audit passed.
  - Exact SHA check-runs: 8 total, 4 SUCCESS and 4 SKIPPED; no failures. Skipped jobs are not platform/package acceptance evidence.
- The convenience `fetch_commit_workflow_runs` wrapper remains PR-trigger-only (FR-005); raw GitHub API `actions/runs?head_sha=<SHA>` plus `commits/<SHA>/check-runs` is the verified push-CI fallback.
- Recovery-lock source recheck confirms the primary operation lock has PID/hostname/token metadata, while the secondary `.update-operation-lock.recovery` directory has no owner lease. A crash during stale-lock recovery can leave a persistent fail-closed lock. A naive stale-PID check followed by rename has a check/rename race and must not be implemented.
- No runtime code change was made: a local clone attempt failed before checkout with DNS resolution error `Could not resolve host: github.com`. No local branch or working tree was created; local tests/build remain NOT RUN.
- R6-WP09C remains PARTIAL / trust-root owner-policy blocked. No key, signature, artifact publication, or Production configuration was changed.
- Physical Windows 11/macOS 14/15 and Adobe Audition 25.x acceptance remains NOT RUN.
- Next execution: obtain a content-complete main checkout or an equivalent testable source environment; design and process-kill-test a race-safe recovery-lock lease protocol before changing updater locking. In parallel, continue owner-independent R6 evidence work; do not invent a Production trust root.


## Mainline continuation — 2026-11-29 — exact HEAD and terminal CI reconciliation

This section is the current remote-state record and supersedes any earlier statement in this document that the latest documentation commit's push CI was pending or unavailable.

- **Repository:** `bijanbijane/Audiocode` (public); default branch / only authorized development branch: `main`.
- **Previous observed main HEAD:** `dd93aa8a8585c976f7ccd25dad2b95cf8c1615cc` — `docs(state): record exact push CI and recovery lock findings`. Superseded by the current-main continuation below.
- **Recent mainline sequence:** consolidation `c3b778b68c280b51c7417e9ae27de1fd5cfbed27`; reconciliation `79197820f1c43abb18d24df69c9b420961ad0785`, `b1f61935f66cb0265e5f15427eb6003015614b5d`, `6ecb602fda7539af25f94451001228f5b0c60c51`; R0 audit `ed3901ab73d652f5865a6ad6f3527737e984cbb3`; current execution-state update `dd93aa8a8585c976f7ccd25dad2b95cf8c1615cc`. No branch or worktree was created for this main-only continuation.
- **Exact-SHA push CI for `dd93aa8`: PASS.** Raw GitHub Actions REST query filtered by exact `head_sha` returned:
  - Architecture Governance, Reliability & Release Quality Gate — [run 46239726962](https://github.com/bijanbijane/Audiocode/actions/runs/46239726962): COMPLETED / SUCCESS. Core job completed frozen Bun install, Rust license/supply-chain audit, zero-circular-dependency check, SBOM generation, TypeScript compilation, Vitest integration/quality suites, unit/reliability/fault-injection tests, E2E quality gates, production bundle and release-manifest verification.
  - AVAPARDAZ Quality & Release Gates — [run 46239726961](https://github.com/bijanbijane/Audiocode/actions/runs/46239726961): COMPLETED / SUCCESS. Level 1 lint/typecheck/build, Levels 2–4 real ORT/offline/DSP/workflow/linguistic/IPC/security suites, and Level 5 CEP packaging/supply-chain audit passed.
  - Exact commit check-runs: 8 total — 4 SUCCESS, 4 SKIPPED, 0 FAILED, 0 IN_PROGRESS. Skipped: cross-target installer package build, native binary verification, native Sherpa provisioning, Koochik model provenance/license verification. These skips do not constitute cross-platform packaging or model-provenance acceptance.
- **CI retrieval method:** use `GET /repos/{owner}/{repo}/actions/runs?head_sha=<SHA>` and `GET /repos/{owner}/{repo}/commits/<SHA>/check-runs`; the convenience workflow wrapper remains PR-trigger-only (Failure Registry FR-005).
- **Working tree / local state:** no local checkout exists in this execution environment. The previously attempted clone failed before checkout due DNS resolution (`Could not resolve host: github.com`; FR-013). Local lint, tests and build are NOT RUN. Remote API reads and hosted CI are not a substitute for a local working-tree inspection.
- **R6-WP09C:** PARTIAL. Production trust-root ownership/key custody and lifecycle, publisher-authenticated installer/update artifacts, exhaustive legacy updater production reachability, and physical platform acceptance remain open. No trust key, signing, publishing, deployment or Production setting was changed.
- **Recovery-lock risk:** secondary `.update-operation-lock.recovery` has no owner lease. A process crash can leave it fail-closed; naive stale-PID check/rename has a race. Keep the current fail-closed behavior until a race-safe protocol and process-kill/concurrency regression can be tested in a content-complete checkout.
- **Next safe action:** restore a content-complete `main` checkout in an environment with working DNS; then implement and test the recovery-lock lease protocol with crash/concurrency regressions. In parallel, prepare the owner decision packet for the remaining signing/trust-root lifecycle. Do not fabricate owner policy or promote skipped platform jobs to PASS.


## Mainline continuation — 2026-11-29 — cdb3620 exact CI terminal result

- **Current observed main HEAD:** `cdb362070d4520a60c598049b509b1357366638e` — `docs(state): reconcile exact main CI and resume gates`. Parent: `dd93aa8a8585c976f7ccd25dad2b95cf8c1615cc`.
- Repository metadata re-read: public `bijanbijane/Audiocode`; default branch `main`; linked GitHub account permissions include `push=true`. No alternate branch, worktree, or PR was used.
- **Exact-SHA push CI for cdb3620: PASS.**
  - Architecture Governance, Reliability & Release Quality Gate — [run 46240135840](https://github.com/bijanbijane/Audiocode/actions/runs/46240135840): COMPLETED / SUCCESS.
  - AVAPARDAZ Quality & Release Gates — [run 46240135853](https://github.com/bijanbijane/Audiocode/actions/runs/46240135853): COMPLETED / SUCCESS.
  - Exact commit check-runs: 8 total; 4 SUCCESS, 4 SKIPPED, 0 FAILED, 0 IN_PROGRESS. Skipped jobs are cross-target installer build, native binary verification, Sherpa provisioning, and Koochik model provenance/license verification. Do not treat skips as platform acceptance.
- Source review at exact main confirmed the SemVer numeric-prerelease leading-zero guard remains present. Updater recovery mutex remains a plain atomic `mkdir` directory without owner lease; process termination while holding it can leave a fail-closed stale mutex. Existing regression verifies live-lock refusal and competing update serialization but does not kill a process while it owns the recovery mutex.
- **No runtime code changed in this continuation.** Recovery-lock redesign remains gated on a race-safe ownership protocol and process-kill/concurrency tests. The prior clone failure FR-013 remains: local checkout/build/test/lint NOT AVAILABLE / NOT RUN; do not repeat the same clone without a material DNS/network change.
- R6-WP09C remains PARTIAL: Production trust-root ownership/key lifecycle, publisher-authenticated installer/update artifacts, exhaustive production reachability, and physical Windows/macOS/Audition acceptance remain open. No Production key, signing, publication, deployment, or live configuration was changed.
- **Next action:** obtain a testable content-complete `main` checkout through a materially different, authorized environment; then implement the recovery-mutex owner/lease protocol and process-kill regression. Continue owner-independent WP09C reachability evidence; do not invent Production trust policy.


## Mainline continuation — 2026-11-29 — Node API account-status enforcement and exact CI

- **Current observed main HEAD:** `2cf462680ce5aaeba0d5065ad779376c18053672` — `docs(auth): document immediate account status enforcement`. Parent: `86292b31b2e2789f3ccfdcdeebdd23ee289f6c5b`; implementation commit: `954f52260c5adfb8a395923c1bf8bc637acd5fb5`.
- **Runtime change:** the legacy Fastify/PostgreSQL protected-request preHandler now performs strict EdDSA JWT verification, then queries the current `users(id,status)` row. Missing or non-ACTIVE users receive HTTP 401 `ACCOUNT_INACTIVE`; database lookup failures receive HTTP 503 `AUTHENTICATION_UNAVAILABLE`. No authenticated user context is assigned when either check fails. Existing token wire format is unchanged.
- **Regression coverage:** `backend/src/server.test.ts` now verifies that suspension takes effect while the JWT remains cryptographically valid, and that database lookup failure fails closed with 503. It asserts the request receives no authenticated user context in either case.
- **Documentation:** `backend/README.md` now records that both PostgreSQL/Fastify and Cloudflare Worker protected requests enforce current account status and fail closed on database errors.
- **Commit sequence:** `954f5226` implementation; `86292b31` regression tests; `2cf46268` documentation. The first implementation-only Platform API run `46252131275` failed because the pre-existing test mock did not return account rows. The mock and regression assertions were corrected in `86292b31`; the exact code+test commit passed. This intermediate failure is retained, not hidden.
- **Exact latest-HEAD hosted CI for `2cf462680ce5aaeba0d5065ad779376c18053672`: PASS.**
  - Architecture Governance run [46252187955](https://github.com/bijanbijane/Audiocode/actions/runs/46252187955): COMPLETED / SUCCESS. Core TypeScript, dependency/license audit, circular-dependency check, SBOM, Vitest, unit/reliability/fault-injection, E2E quality gates, production bundle and release-manifest verification all passed. Four conditional cross-target/native/model jobs were SKIPPED.
  - AVAPARDAZ Quality & Release Gates run [46252187921](https://github.com/bijanbijane/Audiocode/actions/runs/46252187921): COMPLETED / SUCCESS. Level 1 lint/typecheck/build, Levels 2–4 ORT/DSP/workflow/linguistic/IPC/security suites, and Level 5 CEP/supply-chain audit passed.
  - Exact SHA check-runs: 8 total; 4 SUCCESS and 4 SKIPPED; 0 FAILED and 0 IN_PROGRESS. Skipped jobs do not establish cross-target installer, native binary, Sherpa runtime, or model-provenance acceptance.
- **Local validation:** NOT RUN; no local checkout or working tree is available, and the prior clone failed before checkout due DNS (FR-013). Hosted CI is not represented as a local test run.
- **Unchanged release blockers:** R6-WP09C remains PARTIAL. Production trust-root ownership/key custody/lifecycle, publisher-authenticated installer/update artifacts, exhaustive legacy updater production reachability, and physical Windows/macOS + Adobe Audition acceptance remain unresolved. No Production deployment, signing-key change, D1 migration, or live-data mutation was performed.
- **Next action:** continue owner-independent R6 security/reliability work only where source and test evidence can be completed safely. The recovery-mutex lease redesign still requires a race-safe protocol and process-kill/concurrency regression in a content-complete test environment. Do not invent Production trust policy or promote skipped CI jobs to PASS.


## Cloudflare live integration audit — 2026-11-29

- **Cloudflare account inventory was inspected read-only.** Production D1 `audiocode-db` exists at the repository-configured ID. Direct `sqlite_master` SQL confirmed the 9 application tables (`users`, `subscriptions`, `payment_orders`, `payment_webhook_events`, `device_seats`, `offline_license_leases`, `usage_events`, `error_reports`, `schema_migrations`) and indexes. The Cloudflare D1 list metadata reports `num_tables: 0`, contradicting direct SQL; use direct catalog query as authoritative evidence.
- **Live migration state:** `schema_migrations` contains only `0001_platform_core`. `0002_license_seat_index.sql` is not applied to Production. No production migration was run during this audit.
- **Live application data:** zero rows in `users`, `subscriptions`, `usage_events`, and `offline_license_leases` at audit time. The audit issued only SELECT queries; no application rows were created or changed.
- **Worker inventory:** `audiocode-backend` and `audiocode-frontend` are absent from the connected account; exact Worker settings/deployment lookups return 404. Thus the actual live request path Frontend Worker → Backend Worker Service Binding → D1 does not exist yet.
- The account's `englishcode-backend-dev` and `englishcode-frontend-dev` are distinct services for another application. The backend D1 binding points to `englishcodeapp-dev`; frontend service binding points to `englishcode-backend-dev`. Do not repurpose or count them as AudioCode Workers.
- **Repository source wiring:** frontend Worker Wrangler config declares Service Binding `BACKEND → audiocode-backend`; frontend code forwards same-origin `/platform-api/*` unchanged. Backend Wrangler config declares `DB → audiocode-db` and Rate Limiting bindings. These declarations do not create live bindings until deployment.
- **Browser integration gap:** `src/platform/PlatformApiClient.ts` provides same-origin API methods and contract tests, but primary Studio entrypoint `src/App.tsx` does not import/instantiate it. README also explicitly states usage/error event call sites are not wired. Consequently, no evidence yet that the actual Studio UI uses Worker registration/login or telemetry.
- **Test evidence:** `backend/src/cloudflare-frontend.test.ts` exercises mocked Assets/Service bindings (API proxy preservation, SPA fallback, security headers, WASM and backend-unavailable behavior). `backend/src/cloudflare-backend.d1.test.ts` exercises isolated Miniflare D1 atomic lease/concurrency behavior. These are local simulation/contract tests, not production Worker connectivity tests.
- **Status:** Cloudflare app deployment and integration are **SOURCE IMPLEMENTED / NOT DEPLOYED / NOT LIVE-VERIFIED**. No Worker, route, custom domain, secret, or Production setting was changed. Required gates: explicit approval for Production deployment; recover and verify the existing production Ed25519 key pair/key ID/version; validate scrypt CPU latency and bindings; wire the approved UI auth flow to PlatformApiClient; then deploy backend first, frontend second, and run browser + live D1 smoke tests.
- **Latest documentation evidence:** `cloudflare/README.md` now records this live account reconciliation. Current mainline commit for this Cloudflare audit is `48a2db1b4b334402a705b3be5304f5e6796be97d` (Cloudflare README); this execution-state update follows it.


## Exact-HEAD Cloudflare source validation — 2026-11-29

For main HEAD `eded0691b27e718d5cc0ae547b4d79ce4`:

- AVAPARDAZ Quality & Release Gates run [46275433407](https://github.com/bijanbijane/Audiocode/actions/runs/46275433407): COMPLETED / SUCCESS. Level 1 lint/typecheck/production build, Levels 2–4 real ONNX/WASM and regression suites, and Level 5 CEP/supply-chain checks passed. Both backend and frontend Wrangler dry-runs passed; the Cloudflare-specific static-assets build and compressed WASM budget checks passed.
- Architecture Governance run [46275433396](https://github.com/bijanbijane/Audiocode/actions/runs/46275433396): COMPLETED / SUCCESS. Typecheck, Vitest integration/quality suites, unit/reliability/fault-injection tests, E2E quality gates, production build and runtime manifest checks passed.
- Four conditional native/installer/model-provenance checks were SKIPPED by workflow conditions; they are not counted as passed.
- These are source/build/contract validations only. They do not prove deployed Workers, production secrets, live service binding, browser login, or D1 request flow.
- Live account audit remains unchanged: `audiocode-backend` and `audiocode-frontend` are absent; `audiocode-db` exists with migration `0001_platform_core` only and zero application rows in the audited tables. The Studio entrypoint does not instantiate `PlatformApiClient`.
- No Worker deployment, route/domain change, secret mutation, D1 migration, or application-data write was performed. Production activation remains blocked on the existing Ed25519 key pair/key ID/version being recovered and matched, a product-approved account/login UI integration, and operation-specific deployment approval.


## Main consolidation and test-harness repair — 2026-11-29

- **Owner-directed integration:** the owner explicitly instructed consolidating all outstanding remote branch work onto `main`, then continuing development on `main`. This one-time instruction authorized the required checkout/integration operation; the standing single-developer/main-only policy remains in force after consolidation.
- **Repository:** `bijanbijane/Audiocode`. All remote branch refs were fetched and inspected before integration. Three remote branch tips contained commits not already represented in main and were merged with non-fast-forward merge commits:
  - `origin/feat/platform-auth-session-integration` → merge `235b56d`.
  - `origin/feat/staging-platform-integration` → merge `3ec59a0`.
  - `origin/docs/readme-mission-quickstart` → merge `7b3d651` (the README tree content was already equivalent; this incorporates the branch history).
- All other fetched remote branch tips were already ancestors of main and required no additional merge. A post-merge ancestry check confirmed every fetched remote branch tip is contained in main.
- **Published main:** `7b3d6519fb7bca78d64f0e9afa229989280b5d88`; pushed successfully to `origin/main`. A subsequent fetch confirmed local main and origin/main matched exactly and the working tree was clean at that point. No Production deployment or live infrastructure operation occurred.

### Mainline validation and test-harness repairs

- The first full local unit run surfaced four stale test/harness issues outside the newly merged auth source changes. They were corrected without weakening assertions or changing runtime product behavior:
  - IDOR lease route assertion now matches its specific `FORBIDDEN_USER_IDOR_MISMATCH` response; the separate device-seat route retains its generic mismatch contract.
  - Companion IPC handshake fixture now supplies the required ASR and CEP schema versions, and the IPC envelope declares `execution_mode: audition-cep` for an Adobe Audition session.
  - Installer recovery fixture now uses the same sanitized backup token used by the production recovery path when constructing the displaced-directory path.
  - Vitest metadata test was renamed from `.test.ts` to `.spec.ts` so it runs under Vitest rather than being incorrectly loaded by Node's `node:test` runner.
  - Vitest now loads `scripts/test-env.cjs`, ensuring the pinned static FFmpeg/FFprobe binaries are available to Vitest integration tests.
  - `test:unit` now prunes `node_modules`, `dist`, and `coverage` directories before enumerating tests, preventing third-party dependency tests from being executed as project tests.
- **Validation on merged main plus these uncommitted test-only fixes:**
  - `npm run test:separation`: 35 passed, 0 failed.
  - `npm run test:unit`: 859 tests, 836 passed, 0 failed, 23 skipped (model/audio fixtures intentionally provisioned by model-smoke workflows).
  - `npx vitest run`: 32 files, 135 tests passed, 0 failed.
  - `npm run test:quality-gates`: 32 passed, 0 failed.
  - `npm run lint` (TypeScript no-emit): PASS.
  - `npm run build`: PASS.
  - `npm run build:cloudflare`: PASS.
  - Targeted Cloudflare D1 integration: 8 passed, 0 failed after installing the backend's declared Miniflare dependency using the same standalone npm install path as its workflow.
- Build output still reports the existing Vite `__dirname` config-loader warning and large-chunk warning; neither failed the builds.
- No runtime updater/trust-root code was changed in this work package. R6 recovery-lock crash recovery remains open: the secondary recovery mutex lacks an owner lease, and automatic stale-lock reclamation must not use a check-then-rename race. Next priority remains a race-safe ownership design with a real subprocess kill/restart and concurrency regression.
- Current code/test-harness changes are on `main` and are pending final review/commit/push at the time of this note. Re-read Git status and exact HEAD before recording a final commit SHA.


## Follow-up branch-tip reconciliation — 2026-11-29

- A final live `git ls-remote` check found that the staging PR head had advanced beyond the previously cached tracking ref. The refreshed branch tip was `e8f4bc350b3cc2f6539661c0682d9028a3c2f51a`, containing two additional commits not yet in main:
  - `9ba20f8` — include `PlatformSessionStore` source/tests and `PlatformAccountMenu` / `App.tsx` in standalone Platform API workflow path filters; execute the session-store test in that workflow.
  - `e8f4bc3` — clarify the conflict between Cloudflare D1 paid database count on pricing vs limits pages and remove unsupported account-wide count claims.
- Both commits were reviewed; merge-tree preview was clean. The latest staging tip was merged to main in `a3e948b3ddbea63f594ab1fddadd97145bde8f7b` and pushed successfully to origin/main.
- Refreshed all remote heads again and verified all 11 remote branch tips are ancestors of main. The open Draft PR #9 was subsequently no longer returned by the open-PR search (GitHub closed it after the head became an ancestor of main).
- Exact standalone Platform API client/session-store workflow command: 16 tests passed, 0 failed.
- Current local main and origin/main both equal `a3e948b3ddbea63f594ab1fddadd97145bde8f7b`; working tree clean at verification time.
- The test-harness repair commit `ba0d6ae1f7115ea46de6c25ffd42cdfe670c2ba0` is included in main. Earlier full local validation remains applicable to code/test-harness changes; the two final staging commits only alter workflow test selection and Cloudflare documentation. The exact push-triggered CI for `a3e948b` has not yet been independently retrieved; do not mark hosted CI PASS without exact-SHA evidence.


## FR-035 mainline reachability guard — 2026-11-30

**Scope:** Prevent accidental static wiring of the legacy checksum-only updater into production/build source while its lock-recovery and publisher-authenticity concerns remain unresolved. This guard is a source-level control only; it does not repair the legacy updater or prove absence of arbitrary runtime loading.

**Source findings on main before the guard:**
- `src/lifecycle/ProductionReleaseAndBetaEngine.ts` still contains the legacy `.update-operation-lock` + `.update-operation-lock.recovery` directory mutex, same-host PID liveness probe, stale-directory quarantine, and caller-provided `expectedSha256` integrity check.
- Existing tests cover same-process live-owner denial, dead-PID reclamation, and activation journal recovery; they do not establish Windows/Linux process-kill and cross-process crash recovery acceptance.
- Bounded entrypoint inspection found no direct production import of this legacy module. The lifecycle barrel exports `ProductDeliveryAndUpdateEngine`, not `ProductionReleaseAndBetaEngine`. External host loading, reflection, and computed paths remain outside that inspection.

**Changes on GitHub main:**
- `c722dee`: add `scripts/audit-legacy-updater-reachability.mjs`, using the TypeScript Compiler API to inspect non-test source for static imports/re-exports, literal dynamic imports, `require`, import-equals, import-type, target-naming computed import/require expressions, and references to `AvapardazPackageUpdateManager`.
- `1856c44`: add `npm run audit:legacy-updater-reachability`.
- `1d6ea60`: execute the guard in Architecture Governance CI after the circular-dependency check.
- `d52862a`: expand scan roots to include `cloudflare`, `sdk`, `public`, and root `server.ts`, Vite, Vitest, and Playwright configuration; add self-check fixtures for import-equals, import-type, and target-naming computed import/require.

**Exact-SHA validation evidence:**
- On `1d6ea60bb552f9272e04c27b8851bee3caa171c5`, the guard reported PASS across 546 non-test source files with zero static references. Architecture core job passed: frozen Bun install, cargo-deny, circular-dependency check, SBOM, TypeScript lint, Vitest 32 files / 135 tests, unit/reliability 284/284, E2E quality gate 32/32, production build, and release-manifest verification. AVAPARDAZ Levels 1–5 passed. The darwin-arm64 runtime job remained queued, so the Architecture workflow did not reach terminal success.
- Follow-up `d52862ab76fe2a3aaa28ff7d6da09f469009571c` expands coverage and self-checks. Exact-SHA Architecture run `46447409894` and AVAPARDAZ run `46447410003` were IN PROGRESS at documentation time; do not mark this revision validated until terminal run and all job conclusions are confirmed.

**Status:** Static reachability guard implemented; FR-035 remains PARTIAL. The legacy mutex is unchanged. Windows/Linux process-kill and concurrency, native dependency packaging, legacy lock migration, and complete runtime reachability remain unverified. No signing, trust-root provisioning, artifact publication, deployment, or Production operation.


## FR-035 — close audit self-review findings — 2026-11-30

**Selected deliverable:** Resolve the two Important findings from the read-only review of the legacy updater static reachability guard. This is a CI guard hardening package; it does not modify the updater lock or trust/signing implementation.

### Investigation and review evidence

- Prior read-only review task: `3d1c83d3-8350-48bc-89fc-6bc1d2c2429e`, verdict **Approve with follow-ups / no Critical issue**.
- Finding 1: the audit could report PASS if `src/lifecycle/ProductionReleaseAndBetaEngine.ts` was deleted or renamed, because the target itself was not checked before scanning.
- Finding 2: the existing self-test fixtures all contained `ProductionReleaseAndBetaEngine` in their specifiers, so the fast substring branch returned before the relative path-resolution branch was exercised.
- Bounded static inspection still finds no production import/call-site in the inspected source graph. This is not a complete runtime loader proof.

### Test-first sequence and exact evidence

1. Commit `6144abd7d17824ce190b6bd4126c954e6886a99b` added a self-test that resolves a relative specifier to a synthetic target whose name does not contain the legacy module name. Architecture run `46450007984`, core job `141957638124`: **expected RED**. Audit step failed at the new self-test with `Static-audit self-test failed for relative path resolution without a target-name substring` (exit 1).
2. Commit `7a2705b41a0708d8454d45e6629ac3335de7ae3e` parameterized the internal resolver with the expected target path and passed that target through `analyzeSource`. Architecture run `46450401309`, core job `141959017756`: audit step **SUCCESS**, full core quality/reliability/build job **SUCCESS**. AVAPARDAZ run `46450401153` **SUCCESS**. Apple Silicon runtime job was still queued, so the overall Architecture workflow was not terminal.
3. Commit `c98a7b18bf0ad3ebda1d1d5a8df291fc583dbb0d` added a Node test that runs a copied audit script against a temporary fixture repository with the target module absent, plus the package script and CI step. Architecture run `46451218878`, core job `141961968224`: **expected RED**. The audit incorrectly printed PASS with exit 0; the test failed on `audit must not pass when its target module is missing`.
4. Commit `280b867d1700252a0349585cf0b753e070fc85f7` added a fail-closed check that the target path exists and is a regular file before self-tests/scanning; corrected the temporary fixture source newline. Architecture run `46451555221`, core job `141963161534`: target-presence regression test **SUCCESS**, static audit **SUCCESS**, TypeScript lint, Vitest, unit/reliability/fault-injection, E2E quality gates, production bundle and manifest verification all **SUCCESS**. AVAPARDAZ run `46451555182` **SUCCESS**.
- Exact-SHA check-runs for `280b867`: 11 SUCCESS, 1 QUEUED at last poll. The queued check is Native Sherpa Runtime Provisioning — `darwin-arm64`; other native runtime, binary-format and model-provenance jobs were SUCCESS. Overall Architecture workflow was not terminal at last poll; do not claim all cross-target qualification is complete.
- A second read-only OpenHands review was requested for `280b867` (task `e9faf25e-948a-4283-b26b-6974222a6dda`); it was still waiting for a sandbox at documentation time.

### Changed files

- `scripts/audit-legacy-updater-reachability.mjs`: parameterized path resolution and fail-closed target presence/regular-file validation.
- `scripts/audit-legacy-updater-reachability.spec.mjs`: temporary-repository regression proving missing target is rejected.
- `package.json`: `test:audit:legacy-updater-reachability`.
- `.github/workflows/ci-quality-gate.yml`: run the missing-target regression after the static audit.

### Status and boundaries

- The two review findings are **implemented and exact-SHA core-CI validated**. FR-035 remains **PARTIAL**, because the legacy two-directory updater mutex and caller-provided checksum contract are unchanged; Windows/Linux process-kill/concurrency acceptance, native dependency packaging and legacy-lock migration disposition remain open.
- R6-WP08 remains COMPLETED from its earlier exact-SHA 10/10 qualification. WP09C trust-root/signing remains BLOCKED on owner-controlled key-custody/trust-root policy.
- Local tests NOT RUN; validation is hosted GitHub Actions on exact SHAs. Physical Adobe Audition host acceptance NOT RUN.
- No signing, trust-root provisioning, artifact publication, deployment, DNS/domain change, production data operation or user-data mutation occurred.
