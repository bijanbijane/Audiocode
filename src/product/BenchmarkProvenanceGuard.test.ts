import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertBenchmarkProvenanceCompatible } from './BenchmarkProvenanceGuard.ts';

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const TOK = 'c'.repeat(64);

test('AC-03-013: Koochik WER cannot be attributed to a different manifest hash', () => {
  const record = {
    metricName: 'WER' as const,
    value: 0.12,
    provenance: {
      modelId: 'Reza2kn/Shenava-Koochik-v1.0-sherpa-onnx',
      revision: 'koochik-1',
      weightsSha256: HASH_A,
      tokenizerSha256: TOK,
      runtime: 'sherpa-onnx',
    },
  };
  assert.throws(
    () =>
      assertBenchmarkProvenanceCompatible(record, {
        modelId: 'roryh/persian-manifest',
        revision: 'roryh-1',
        weightsSha256: HASH_B,
        tokenizerSha256: TOK,
        runtime: 'onnx',
      }),
    /BENCHMARK_PROVENANCE_MISMATCH/,
  );
  assert.doesNotThrow(() =>
    assertBenchmarkProvenanceCompatible(record, { ...record.provenance }),
  );
});
