/**
 * AC-03-013 — Benchmark metrics may only be attributed to a model identity whose
 * weights/tokenizer hashes match the record. Historical Koochik scores must not
 * be relabeled as Roryh (or any other manifest) without a hash match.
 */

export interface BenchmarkModelProvenance {
  readonly modelId: string;
  readonly revision: string;
  readonly weightsSha256: string;
  readonly tokenizerSha256: string;
  readonly runtime: string;
}

export interface HistoricalBenchmarkRecord {
  readonly metricName: 'WER' | 'CER' | 'DER' | 'JER' | 'OTHER';
  readonly value: number;
  readonly provenance: BenchmarkModelProvenance;
}

const SHA256_RE = /^[a-f0-9]{64}$/;

export function assertBenchmarkProvenanceCompatible(
  record: HistoricalBenchmarkRecord,
  claimed: BenchmarkModelProvenance,
): void {
  for (const hash of [record.provenance.weightsSha256, record.provenance.tokenizerSha256, claimed.weightsSha256, claimed.tokenizerSha256]) {
    if (!SHA256_RE.test(hash)) {
      throw new Error('BENCHMARK_PROVENANCE_HASH_INVALID');
    }
  }
  if (
    record.provenance.modelId !== claimed.modelId ||
    record.provenance.revision !== claimed.revision ||
    record.provenance.weightsSha256 !== claimed.weightsSha256 ||
    record.provenance.tokenizerSha256 !== claimed.tokenizerSha256
  ) {
    throw new Error(
      `BENCHMARK_PROVENANCE_MISMATCH: refusing to attribute ${record.metricName}=${record.value} from ${record.provenance.modelId}@${record.provenance.revision} to ${claimed.modelId}@${claimed.revision}.`,
    );
  }
}
