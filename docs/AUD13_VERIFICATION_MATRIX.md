# AUD-13 Verification Matrix

Base: `origin/main` · Branch: `cursor/aud-13-observability-perf-601f`

| ID | Red test | Fix files | Test command | Result | Acceptance proof |
|---|---|---|---|---|---|
| AC-13-015 | cancel before QUIESCED throws; worker VAD registered | `Aud13OperationRegistry.ts`, `studio-asr.worker.ts`, `BrowserOnnxAsrRuntimeAdapter.ts`, `StudioAsrWorkerClient.ts` | `npx tsx --test src/ops/Aud13Remediation.test.ts` | PASS | cancel aborts + dispose drains; Grep activeJobAborts VAD |
| AC-13-011 | ALIGNED without PCM/CTC throws; duration≠4 | `Aud13AlignmentProvenance.ts`, `CapabilityRegistryAndOrchestrator.ts` | same | PASS | ESTIMATED/UNALIGNED; measured durationMs |
| AC-13-006 | long-form full materialize throws | `Aud13LazyPcm.ts`, `App.tsx` | same | PASS | short-clip ceiling; long-form refuses full PCM |
| AC-13-001 | opt-out zero egress; allowlist | `Aud13DiagnosticsPolicy.ts`, `LocalDiagnosticLogger.ts` | same | PASS | LOCAL_ONLY default; opt-in sanitized |
| AC-13-003 | DEGRADED → HTTP 503 readiness | `Aud13HealthContracts.ts`, `server.ts`, CF/backend health | same | PASS | versioned liveness/readiness; FE no backend claim |
| AC-13-002 | histogram + cardinality bound | `Aud13MetricsHistogram.ts`, `BackendReadThroughCacheAndMetrics.ts` | same | PASS | Prometheus buckets; label cap 64 |
| AC-13-005 | missing digest fails | `Aud13BenchmarkManifest.ts` | same | PASS | fail-closed manifest gate |
| AC-13-014 | heartbeat during async; abort kills | `Aud13AsyncChildProcess.ts`, `StreamingCanonicalAudioIngestion.ts` | same | PASS | no sync ffmpeg on non-WAV ingest |
| AC-13-013 | stdout cap terminate | `Aud13SherpaOutputGuard.ts`, `LocalSherpaNeuralEngine.ts` | same | PASS | single-file caps + typed error |
| AC-13-012 | soak + purge orphans | `Aud13BoundedStores.ts`, `CapabilityRegistryAndOrchestrator.ts` | same | PASS | TTL/max + coordinated purge |
| AC-13-016 | resume reject/timeout no RAF | `Aud13PlaybackGate.ts`, `audioPlayback.ts` | same | PASS | PLAYING only when running |
| AC-13-010 | empty → NOT_COLLECTED | `Aud13PerformanceSession.ts`, `LifecycleManagementModal.tsx` | same | PASS | session-owned monitor; workload metrics |
| AC-13-004 | parent-child + no PII | `Aud13Correlation.ts` | same | PASS | headers/context chain; sensitive reject |
| AC-13-007 | storage fail → banner + export | `LocalDiagnosticLogger.ts`, `LifecycleManagementModal.tsx` | same | PASS | degraded UX + exportSanitizedBundle |

Command:

```bash
NODE_OPTIONS='--require=./scripts/test-env.cjs' npx tsx --test --test-concurrency=1 src/ops/Aud13Remediation.test.ts
```
