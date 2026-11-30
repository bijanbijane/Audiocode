# Execution Task 09 — Host Application and Audio Tool Integration

## Implemented

- The CEP panel now obtains the host version from the existing ExtendScript bridge instead of advertising a hardcoded Audition 24.0.
- The CEP panel and Companion handshake explicitly reject unavailable, malformed, or pre-24.0 Audition versions. The CEP manifest and package metadata now use the same 24.0 minimum as the active-document and processing capability contracts.
- Selecting an audio file now takes precedence over a stale manual/active-document path. Source-change protection is applied only to jobs submitted from the active Audition document, not unrelated selected files.
- Persisted-job reconnect errors, including unsupported-host errors, are shown in the panel.

## Changed files

- `packages/audition-cep-plugin/CSXS/manifest.xml`
- `packages/audition-cep-plugin/client/app.js`
- `packages/audition-cep-plugin/jsx/auditionHost.jsx`
- `packages/audition-cep-plugin/scripts/package-plugin.mjs`
- `src/host-bridge/audition/AuditionHostAdapter.ts`
- `src/host-bridge/companion/CompanionIpcBridge.ts`
- `src/host-bridge/companion/__tests__/CompanionProductionIpcAndCep.test.ts`
- `src/host-bridge/companion/__tests__/LocalCompanionAndSecurity.test.ts`
- `docs/AVAPARDAZ/EXECUTION_TASK_09.md`

## Tests and validation

| Command | Result |
| --- | --- |
| `NODE_OPTIONS='--require=./scripts/test-env.cjs' npx tsx --test --test-concurrency=2 src/host-bridge/companion/__tests__/CompanionProductionIpcAndCep.test.ts src/host-bridge/companion/__tests__/LocalCompanionAndSecurity.test.ts` | Passed: 16 tests, 0 failures. Includes mocked ExtendScript version reporting, unavailable-host behavior, and Companion rejection of unsupported versions. |
| `npm run typecheck` | Passed. |
| `npm run lint` | Passed (repository lint script runs typecheck). |
| `npm run build` | Passed. Vite emitted existing configuration and large-chunk warnings. |
| `node --check packages/audition-cep-plugin/client/app.js && node --check < packages/audition-cep-plugin/jsx/auditionHost.jsx && git diff --check` | Passed. |
| `node packages/audition-cep-plugin/scripts/package-plugin.mjs` | Passed; packaged 9 files. Verified generated metadata declares `Adobe Audition (AUDT >= 24.0)`; generated archive and manifest were removed after validation. |

## Host testing and remaining blockers

- Real Audition host versions tested: none.
- Mocked checks exercised a reported `25.0.0.55` host version, unavailable host behavior, and Companion handshakes accepting 24.0 while rejecting 23.9. These do not establish desktop Audition compatibility.
- Real CEP/ExtendScript execution and host-version compatibility still require an installed Adobe Audition environment on macOS or Windows.
