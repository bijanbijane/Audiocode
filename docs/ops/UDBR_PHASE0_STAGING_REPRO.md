# UDBR Phase 0 — Staging prepare 404 reproduction

**Date:** 2026-12-11  
**Branch tip (pre-implementation):** `cursor/udbr-model-delivery-staging-74e1` based on `main` @ `dfaf07e` + cherry-pick `a61ef40`

## Reproduction

| Request | Status | Body |
|---|---|---|
| `POST https://audiocode-frontend-staging.bijanbijane-1.workers.dev/api/v1/local-models/shenava-rizen/prepare` | **404** | `{"error":"NOT_FOUND"}` |
| `POST https://audiocode-backend-staging.bijanbijane-1.workers.dev/api/v1/local-models/shenava-rizen/prepare` | **404** | `{"error":"NOT_FOUND"}` |
| `GET …/healthz` (frontend) | 200 | Frontend liveness ok |

Causal path matches design E-005/E-006: installer prepare POST is proxied to Backend Worker; route absent → 404 → Express/Companion prerequisite → `MODEL_NOT_INSTALLED`.

## Pinned artifact hashes (verified extract from k2-fsa release tar.bz2)

| File | Bytes | SHA-256 |
|---|---|---|
| `model.int8.onnx` | 38,183,269 | `6bdd4ab80626ddfe0b19338a5c96fcc4f2021ad78899cece20a805a48dc5250d` |
| `tokens.txt` | 12,236 | `8e192963f6e666dfa5721e5cbd4710bc1ef592460a45f08cefc94b2db16a6954` |

Source archive: `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-ctc-fa-shenava-rizeh-v1.0-non-streaming-int8-2026-06-26.tar.bz2`

## Delivery decision for Phase 1

R2 is disabled on the Cloudflare account. Staging serves a signed catalog from the Backend Worker and streams immutable artifacts via Worker Range proxy from the Audiocode GitHub release `model-catalog-rizeh-int8-v1.0.0`.
