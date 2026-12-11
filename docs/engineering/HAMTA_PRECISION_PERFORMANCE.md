# HAMTA Precision — Performance Notes

**Date:** 2026-12-11  
**Branch:** `cursor/hamta-precision-e70d`  
**Policy:** Optimize only where measurements prove a worker/WASM bottleneck.

---

## Measurements taken

| Path | Observation |
| :--- | :--- |
| Controlled CTC synthetic eval (`scripts/eval-hamta-alignment.ts`) | CTC path ~13 ms wall; VAD/segment path ~19 ms on the same fixture |
| `HamtaAlignmentEngine` constructor | <1 ms |
| Unit suites (`PrecisionWordCutPlanner`, duration/pause, harness, engine) | 22 tests in ~0.4 s |

Disk inventory from capability inspect:

- Active CTC/ONNX aligner weights: **not bundled** (`dedicatedCtcAlignerWeightsPresentOnDisk: false`)
- Model tokens present; ONNX weights absent in this snapshot

---

## Conclusion

No proven worker/WASM CTC hot path is exercisable with production weights in this environment. The precision remediation therefore **does not** add heavy dependencies, rewrite the Viterbi loop, or introduce a parallel aligner.

When a Persian CTC ONNX checkpoint is present, re-profile:

1. Frame-posterior decode + log-domain Viterbi on long files / chunked cooperative alignment
2. Worker marshalling of `Float32Array` PCM vs transferable ownership
3. Studio adapter token projection after multi-word ripple cuts

Until then, performance status is **MEASURED_NO_BOTTLENECK_REQUIRING_CHANGE**.
