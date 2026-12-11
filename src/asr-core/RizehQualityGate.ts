/**
 * AC-07-002 Path B: Rizeh full-benchmark gate.
 * Without a complete artifact, quality status is NOT_VERIFIED and full/production claims fail.
 */

export const RIZEH_QUALITY_STATUS = 'NOT_VERIFIED' as const;

export interface RizehBenchmarkArtifactV1 {
  readonly schemaVersion: 1;
  readonly modelId: string;
  readonly modelHashOrRevision: string;
  readonly runtimeVersion: string;
  readonly device: string;
  readonly corpusId: string;
  readonly corpusSplit: string;
  readonly protocolId: string;
  readonly normalization: string;
  readonly sampleCount: number;
  readonly rawWER: number;
  readonly rawCER: number;
  readonly normalizedWER: number;
  readonly normalizedCER: number;
  readonly RTF: number;
  readonly createdAt: string;
  readonly gitSha: string;
}

export interface RizehQualityGateResult {
  readonly status: 'VERIFIED' | 'NOT_VERIFIED' | 'BLOCKED';
  readonly reason: string;
  readonly artifact: RizehBenchmarkArtifactV1 | null;
}

const REQUIRED_ARTIFACT_FIELDS: Array<keyof RizehBenchmarkArtifactV1> = [
  'schemaVersion',
  'modelId',
  'modelHashOrRevision',
  'runtimeVersion',
  'device',
  'corpusId',
  'corpusSplit',
  'protocolId',
  'normalization',
  'sampleCount',
  'rawWER',
  'rawCER',
  'normalizedWER',
  'normalizedCER',
  'RTF',
  'createdAt',
  'gitSha',
];

export function parseRizehBenchmarkArtifact(raw: unknown): RizehBenchmarkArtifactV1 | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Partial<RizehBenchmarkArtifactV1>;
  if (a.schemaVersion !== 1) return null;
  for (const key of REQUIRED_ARTIFACT_FIELDS) {
    if (a[key] === undefined || a[key] === null || a[key] === '') return null;
  }
  if (typeof a.sampleCount !== 'number' || a.sampleCount < 100) return null;
  return a as RizehBenchmarkArtifactV1;
}

/**
 * Enforceable release gate: incomplete/missing artifact → NOT_VERIFIED / BLOCKED for full claims.
 */
export function evaluateRizehQualityGate(params: {
  readonly artifact?: unknown;
  readonly claimFullOrProductionReady?: boolean;
}): RizehQualityGateResult {
  const artifact = parseRizehBenchmarkArtifact(params.artifact);
  if (!artifact) {
    if (params.claimFullOrProductionReady) {
      return {
        status: 'BLOCKED',
        reason: 'RIZEH_FULL_BENCHMARK_ARTIFACT_REQUIRED',
        artifact: null,
      };
    }
    return {
      status: 'NOT_VERIFIED',
      reason: 'RIZEH_BENCHMARK_ARTIFACT_MISSING_OR_INCOMPLETE',
      artifact: null,
    };
  }
  if (!/rizeh/i.test(artifact.modelId)) {
    return {
      status: 'BLOCKED',
      reason: 'ARTIFACT_MODEL_ID_NOT_RIZEH',
      artifact,
    };
  }
  return { status: 'VERIFIED', reason: 'OK', artifact };
}

/** Reject copy that labels Koochik scores as Rizeh quality. */
export function assertNoKoochikScoreMislabel(text: string): void {
  const patterns = [
    /rizeh[\s\S]{0,80}koochik/i,
    /koochik[\s\S]{0,80}as\s+rizeh/i,
    /rizeh[\s\S]{0,40}WER\s*[:=]\s*0\.?0*124/i,
  ];
  for (const re of patterns) {
    if (re.test(text)) {
      throw new Error(`KOOCHIK_SCORE_MISLABEL_AS_RIZEH: matched ${re}`);
    }
  }
}

export function rizehProductCapabilitySummary(): {
  readonly modelId: string;
  readonly qualityStatus: typeof RIZEH_QUALITY_STATUS;
  readonly fullBenchmarkAvailable: false;
  readonly noteFa: string;
  readonly noteEn: string;
} {
  return {
    modelId: 'sherpa-onnx-nemo-ctc-fa-shenava-rizeh',
    qualityStatus: RIZEH_QUALITY_STATUS,
    fullBenchmarkAvailable: false,
    noteFa: 'کیفیت کامل Rizeh روی FLEURS هنوز تأیید نشده است (NOT_VERIFIED).',
    noteEn: 'Rizeh full FLEURS quality is NOT_VERIFIED until a complete benchmark artifact exists.',
  };
}
