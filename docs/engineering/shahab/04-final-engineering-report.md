# Shahab Final Engineering Report

## 1. Repository Baseline

- Remote and branch match the authorized repository baseline.
- HEAD before changes: `7e726a51e1c51ebdc171c22e51856dda379246d5`.

## 2. Root Cause

The browser and lifecycle installers lacked an exact active-manifest short-circuit. Repeated requests could enter the Range download loop again.

## 3. Architecture Changes

- Added exact manifest short-circuit in `BrowserPersianModelInstaller`.
- Added active-pointer and active-descriptor short-circuit in `LocalModelLifecycleManager`.
- Reduced transcript-panel operational controls to preserve one main transcribe entry point.

## 4. Modified Files

- `src/lifecycle/BrowserPersianModelInstaller.ts`
- `src/lifecycle/LocalModelLifecycleManager.ts`
- `src/lifecycle/BrowserPersianModelInstaller.test.ts`
- `src/lifecycle/LocalModelLifecycleManager.test.ts`
- `src/components/TranscriptPanel.tsx`
- `src/App.tsx`
- Engineering reports under `docs/engineering/shahab/`.

## 5. Storage Verification

OPFS remains durable, chunked, size-checked, and SHA-256-verified. The new tests verify that exact reinstallation preserves the active model and no stream fetch occurs.

## 6. Runtime Verification

Unit-level lifecycle and installer verification passed.

Focused Chromium Playwright verification passed for the transcript ASR path, including exactly one primary transcribe control and zero inline browser/native install controls.

A real Chromium test installed the 38,195,505-byte Shenava-Rizeh ONNX artifact into OPFS, refreshed the page, and observed 0 bytes of additional model-artifact transfer after Refresh.

The native Sherpa runtime was installed from the official release and real inference passed twice on the bundled 0.wav sample. A fresh engine instance also performed identical real inference without changing the model SHA-256.

## 7. Download Verification

The regression test counted zero additional ONNX Range requests after the second identical install.

## 8. Frontend Verification

Inline browser/native installation controls were removed from the transcript panel. The main transcribe action remains the primary orchestration entry point.

## 9. Test Matrix

- Focused browser installer/lifecycle tests: 12 passed, 0 failed.
- TypeScript typecheck: passed.
- Production Vite build: passed.
- Chromium Playwright focused transcript test: 1 passed, 0 failed.
- Repeat ONNX Range download regression: 0 additional Range requests after a repeated verified install.
- Live Chromium OPFS install + Refresh network byte audit: passed; 38,195,505 bytes first install, 0 bytes after Refresh.
- Native real-model inference: passed twice, plus a fresh-engine restart test.
- Browser restart and physically disconnected offline browser inference: unavailable.

## 10. Security Review

No security policy or HTTPS allowlist changes were introduced. Existing SHA-256, atomic promotion, and rollback behavior remain in place.

## 11. Remaining Risks

Actual browser refresh, browser restart, logout, network-offline inference, two-tab concurrency, and real-model transcription require browser-level validation. This environment did not provide that evidence.

## 12. Final Status

**PARTIAL** — The repeat-download root cause was corrected and regression-tested, but live browser/offline evidence remains unavailable.
