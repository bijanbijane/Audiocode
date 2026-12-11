/**
 * AC-13-005 — Immutable benchmark reproducibility manifest + fail-closed gate.
 */
import crypto from 'node:crypto';

export const BENCHMARK_MANIFEST_REQUIRED_FIELDS = [
  'commitSha',
  'modelDigest',
  'runtime',
  'hardware',
  'datasetHash',
  'configHash',
  'durationMs',
  'sampleCount',
] as const;

export interface BenchmarkManifest {
  readonly schemaVersion: 1;
  readonly commitSha: string;
  readonly modelDigest: string;
  readonly runtime: string;
  readonly hardware: string;
  readonly datasetHash: string;
  readonly configHash: string;
  readonly durationMs: number;
  readonly sampleCount: number;
  readonly percentiles?: { readonly p50?: number; readonly p95?: number; readonly p99?: number };
  readonly defaultModelPerfClaimAllowed?: boolean;
}

export function assertBenchmarkManifest(manifest: Partial<BenchmarkManifest>): asserts manifest is BenchmarkManifest {
  for (const field of BENCHMARK_MANIFEST_REQUIRED_FIELDS) {
    const v = (manifest as Record<string, unknown>)[field];
    if (v === undefined || v === null || v === '') {
      throw new Error(`BENCHMARK_MANIFEST_MISSING:${field}`);
    }
  }
  if (!/^[0-9a-f]{40}$/i.test(String(manifest.commitSha)) && String(manifest.commitSha) !== 'UNKNOWN') {
    if (String(manifest.commitSha).length < 7) throw new Error('BENCHMARK_MANIFEST_BAD_COMMIT');
  }
  if (!/^[0-9a-f]{64}$/i.test(String(manifest.modelDigest))) {
    throw new Error('BENCHMARK_MANIFEST_BAD_MODEL_DIGEST');
  }
  if (!/^[0-9a-f]{64}$/i.test(String(manifest.datasetHash))) {
    throw new Error('BENCHMARK_MANIFEST_BAD_DATASET_HASH');
  }
  if (!Number.isFinite(manifest.durationMs) || (manifest.durationMs as number) < 0) {
    throw new Error('BENCHMARK_MANIFEST_BAD_DURATION');
  }
  if (!Number.isFinite(manifest.sampleCount) || (manifest.sampleCount as number) < 0) {
    throw new Error('BENCHMARK_MANIFEST_BAD_SAMPLE_COUNT');
  }
}

export function hashFixture(content: string): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

export function assertDefaultModelPerfClaim(manifest: BenchmarkManifest): void {
  assertBenchmarkManifest(manifest);
  if (manifest.defaultModelPerfClaimAllowed === true && manifest.sampleCount < 1) {
    throw new Error('BENCHMARK_PERF_CLAIM_WITHOUT_SAMPLES');
  }
  if (manifest.defaultModelPerfClaimAllowed === true && !manifest.percentiles?.p95) {
    throw new Error('BENCHMARK_PERF_CLAIM_WITHOUT_PERCENTILES');
  }
}
