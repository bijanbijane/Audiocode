# Shahab Repository Forensics

## Baseline

- Repository: `bijanbijane/Audiocode`
- Remote: `https://github.com/bijanbijane/Audiocode`
- Branch: `main`
- HEAD: `7e726a51e1c51ebdc171c22e51856dda379246d5`
- Initial worktree: clean

## Technology

- Node.js: repository engine `>=22`
- Package manager: Bun 1.4.5 declared in `package.json`
- Framework: React 19 / Vite 8 / TypeScript 6
- Native runtime: Sherpa-ONNX CPU
- Browser runtime: ONNX Runtime Web / WASM
- Browser model storage: OPFS chunk storage
- Tests: Node `tsx --test`, Vitest, Playwright

## Primary execution paths

- Browser/model UI: `src/App.tsx:3275` and `src/App.tsx:3059`
- Browser installer: `src/lifecycle/BrowserPersianModelInstaller.ts`
- OPFS lifecycle: `src/lifecycle/LocalModelLifecycleManager.ts`
- Native engine: `src/asr-core/LocalSherpaNeuralEngine.ts`
- Companion HTTP service: `src/host-bridge/companion/LocalCompanionService.ts`
- Native worker: `companion/shahab_sherpa_worker.py`
- Single download router: `src/lifecycle/LocalModelArtifactHttpRouter.ts`
- Main transcription control: `src/components/TranscriptPanel.tsx`
