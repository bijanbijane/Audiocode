import fs from 'node:fs';
import path from 'node:path';

export interface CompactModelCandidate {
  readonly variantId: string;
  readonly label: string;
  readonly uncompressedBytes: number;
  readonly uncompressedMiB: number;
  readonly transportCompressedBytes: number | null;
  readonly transportCompressedMiB: number | null;
  readonly parameterCount: number | null;
  readonly hashSha256: string | null;
  readonly measuredColdLoadMs: number | null;
  readonly measuredWarmRtf: number | null;
  readonly measuredPeakRssMiB: number | null;
  readonly measuredTrackAWer: number | null;
  readonly measuredTrackACer: number | null;
}

export interface CompactModelResearchResult {
  readonly missionId: 'SHAHAB-020';
  readonly generatedAtUtc: string;
  readonly candidates: readonly CompactModelCandidate[];
  readonly recommendation: string;
}

export function runShahab020CompactModelResearch(params: {
  readonly activeModelTotalBytes: number;
  readonly activeModelHash: string;
  readonly variantBTotalBytes?: number;
  readonly variantBHash?: string;
  readonly variantDGzipBytes?: number;
  readonly measuredParameterCount?: number | null;
  readonly measuredColdLoadMs?: number | null;
  readonly measuredWarmRtf?: number | null;
  readonly measuredPeakRssMiB?: number | null;
  readonly measuredTrackAWer?: number | null;
  readonly measuredTrackACer?: number | null;
  readonly docsDir?: string;
}): CompactModelResearchResult {
  const bytesToMiB = (bytes: number): number => Number((bytes / (1024 * 1024)).toFixed(2));
  const activeMiB = bytesToMiB(params.activeModelTotalBytes);
  const gzipBytes =
    typeof params.variantDGzipBytes === 'number' && params.variantDGzipBytes > 0
      ? params.variantDGzipBytes
      : null;
  const gzipMiB = gzipBytes !== null ? bytesToMiB(gzipBytes) : null;
  const parameterCount =
    typeof params.measuredParameterCount === 'number' && Number.isFinite(params.measuredParameterCount)
      ? params.measuredParameterCount
      : null;

  const candidates: CompactModelCandidate[] = [
    {
      variantId: 'VARIANT_A_ACTIVE_INT8',
      label: 'Inherited Frozen Persian Zipformer INT8 Core',
      uncompressedBytes: params.activeModelTotalBytes,
      uncompressedMiB: activeMiB,
      transportCompressedBytes: gzipBytes,
      transportCompressedMiB: gzipMiB,
      parameterCount,
      hashSha256: params.activeModelHash,
      measuredColdLoadMs: params.measuredColdLoadMs ?? null,
      measuredWarmRtf: params.measuredWarmRtf ?? null,
      measuredPeakRssMiB: params.measuredPeakRssMiB ?? null,
      measuredTrackAWer: params.measuredTrackAWer ?? null,
      measuredTrackACer: params.measuredTrackACer ?? null,
    },
  ];

  if (typeof params.variantBTotalBytes === 'number' && params.variantBTotalBytes > 0) {
    candidates.push({
      variantId: 'VARIANT_B_OPTIMIZED',
      label: 'Graph-Optimized INT8 Artifact',
      uncompressedBytes: params.variantBTotalBytes,
      uncompressedMiB: bytesToMiB(params.variantBTotalBytes),
      transportCompressedBytes: gzipBytes,
      transportCompressedMiB: gzipMiB,
      parameterCount,
      hashSha256: params.variantBHash ?? null,
      measuredColdLoadMs: params.measuredColdLoadMs ?? null,
      measuredWarmRtf: params.measuredWarmRtf ?? null,
      measuredPeakRssMiB: params.measuredPeakRssMiB ?? null,
      measuredTrackAWer: params.measuredTrackAWer ?? null,
      measuredTrackACer: params.measuredTrackACer ?? null,
    });
  }

  const compressionSummary =
    gzipMiB !== null ? `gzipped transport size ${gzipMiB.toFixed(2)} MiB` : 'transport compression unmeasured';
  const paramSummary =
    parameterCount !== null ? `${parameterCount.toLocaleString('en-US')} measured parameters` : 'parameter count unmeasured';

  const recommendation = `Retain frozen INT8 core (${activeMiB.toFixed(2)} MiB uncompressed, ${compressionSummary}; ${paramSummary}).`;

  const result: CompactModelResearchResult = {
    missionId: 'SHAHAB-020',
    generatedAtUtc: new Date().toISOString(),
    candidates,
    recommendation,
  };

  if (params.docsDir) {
    try {
      fs.mkdirSync(params.docsDir, { recursive: true });
      fs.writeFileSync(
        path.join(params.docsDir, 'SHAHAB_COMPACT_MODEL_RESEARCH.json'),
        JSON.stringify(result, null, 2),
        'utf8',
      );
    } catch {
      // Ignore write failures in constrained test sandboxes
    }
  }

  return result;
}
