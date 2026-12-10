/**
 * AC-07-007: versioned additive execution manifest persisted beside ASR Result/Job.
 * Missing fields must be the explicit string "UNKNOWN" — never invented values.
 */

export const ASR_EXECUTION_MANIFEST_VERSION = 1 as const;

export type AsrManifestUnknown = 'UNKNOWN';

export interface AsrExecutionManifestV1 {
  readonly manifestVersion: typeof ASR_EXECUTION_MANIFEST_VERSION;
  readonly audioSha256: string | AsrManifestUnknown;
  readonly modelId: string | AsrManifestUnknown;
  readonly modelRevisionOrHash: string | AsrManifestUnknown;
  readonly runtimeVersion: string | AsrManifestUnknown;
  readonly decoder: string | AsrManifestUnknown;
  readonly threads: number | AsrManifestUnknown;
  readonly chunkSeconds: number | AsrManifestUnknown;
  readonly overlapSeconds: number | AsrManifestUnknown;
  readonly resamplerConfigId: string | AsrManifestUnknown;
  readonly resamplerParams: Record<string, unknown> | AsrManifestUnknown;
  readonly ffmpegVersion: string | null | AsrManifestUnknown;
  readonly normalizationProtocolId: string | AsrManifestUnknown;
  readonly createdAtUtc: string;
}

const UNKNOWN: AsrManifestUnknown = 'UNKNOWN';

export function unknownManifestField(): AsrManifestUnknown {
  return UNKNOWN;
}

export function buildAsrExecutionManifest(
  partial: Partial<Omit<AsrExecutionManifestV1, 'manifestVersion' | 'createdAtUtc'>> & {
    readonly createdAtUtc?: string;
  },
): AsrExecutionManifestV1 {
  return {
    manifestVersion: ASR_EXECUTION_MANIFEST_VERSION,
    audioSha256: partial.audioSha256 ?? UNKNOWN,
    modelId: partial.modelId ?? UNKNOWN,
    modelRevisionOrHash: partial.modelRevisionOrHash ?? UNKNOWN,
    runtimeVersion: partial.runtimeVersion ?? UNKNOWN,
    decoder: partial.decoder ?? UNKNOWN,
    threads: partial.threads ?? UNKNOWN,
    chunkSeconds: partial.chunkSeconds ?? UNKNOWN,
    overlapSeconds: partial.overlapSeconds ?? UNKNOWN,
    resamplerConfigId: partial.resamplerConfigId ?? UNKNOWN,
    resamplerParams: partial.resamplerParams ?? UNKNOWN,
    ffmpegVersion: partial.ffmpegVersion === undefined ? UNKNOWN : partial.ffmpegVersion,
    normalizationProtocolId: partial.normalizationProtocolId ?? UNKNOWN,
    createdAtUtc: partial.createdAtUtc ?? new Date().toISOString(),
  };
}

export function serializeAsrExecutionManifest(manifest: AsrExecutionManifestV1): string {
  return JSON.stringify(manifest);
}

export function parseAsrExecutionManifest(raw: unknown): AsrExecutionManifestV1 | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Partial<AsrExecutionManifestV1>;
  if (m.manifestVersion !== ASR_EXECUTION_MANIFEST_VERSION) return null;
  return buildAsrExecutionManifest(m);
}

/** Legacy results without a manifest remain readable; callers get null. */
export function readManifestFromJobRecord(record: {
  readonly executionManifest?: unknown;
  readonly asrExecutionManifest?: unknown;
}): AsrExecutionManifestV1 | null {
  return (
    parseAsrExecutionManifest(record.executionManifest) ??
    parseAsrExecutionManifest(record.asrExecutionManifest)
  );
}

export function assertManifestCompleteness(manifest: AsrExecutionManifestV1): string[] {
  const required: Array<keyof AsrExecutionManifestV1> = [
    'audioSha256',
    'modelId',
    'modelRevisionOrHash',
    'runtimeVersion',
    'decoder',
    'threads',
    'chunkSeconds',
    'overlapSeconds',
    'resamplerConfigId',
    'resamplerParams',
    'ffmpegVersion',
    'normalizationProtocolId',
  ];
  const missing: string[] = [];
  for (const key of required) {
    if (manifest[key] === undefined) missing.push(key);
  }
  return missing;
}
