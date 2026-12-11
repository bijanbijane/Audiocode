/**
 * AC-11-009 — Honest ASR readiness by architecture. Cloud ASR must stay disabled.
 */
import fs from 'node:fs';

export type AsrSupportTier = 'NATIVE_READY' | 'DOCKER_LIMITED' | 'UNSUPPORTED' | 'UNKNOWN';

export interface AsrArchitectureMatrixEntry {
  readonly id: string;
  readonly platform: string;
  readonly arch: string;
  readonly runtime: 'native' | 'docker';
  readonly tier: AsrSupportTier;
  readonly notes: string;
}

export const ASR_ARCHITECTURE_MATRIX: readonly AsrArchitectureMatrixEntry[] = [
  {
    id: 'macos-arm64-native',
    platform: 'darwin',
    arch: 'arm64',
    runtime: 'native',
    tier: 'NATIVE_READY',
    notes: 'Native Companion / host-provisioned sherpa on Apple Silicon.',
  },
  {
    id: 'linux-x64-native',
    platform: 'linux',
    arch: 'x64',
    runtime: 'native',
    tier: 'NATIVE_READY',
    notes: 'Primary sherpa-onnx CPU installer target.',
  },
  {
    id: 'linux-x64-docker',
    platform: 'linux',
    arch: 'x64',
    runtime: 'docker',
    tier: 'NATIVE_READY',
    notes: 'Docker linux/amd64 with verified binary + model.',
  },
  {
    id: 'linux-arm64-docker',
    platform: 'linux',
    arch: 'arm64',
    runtime: 'docker',
    tier: 'DOCKER_LIMITED',
    notes: 'Apple Silicon / ARM64 Docker alone is not inference-ready with current x64 sherpa installer.',
  },
] as const;

export function detectRuntimeContext(
  env: NodeJS.ProcessEnv = process.env,
  arch = process.arch,
  platform = process.platform,
): {
  readonly platform: string;
  readonly arch: string;
  readonly runtime: 'native' | 'docker';
} {
  const inDocker =
    env.AUDIOCODE_RUNTIME === 'docker' ||
    env.AVAPARDAZ_IN_DOCKER === '1' ||
    fs.existsSync('/.dockerenv');
  const normalizedArch = String(arch) === 'x86_64' ? 'x64' : arch;
  return {
    platform,
    arch: normalizedArch,
    runtime: inDocker ? 'docker' : 'native',
  };
}

export function resolveAsrArchitectureSupport(params?: {
  readonly platform?: string;
  readonly arch?: string;
  readonly runtime?: 'native' | 'docker';
}): AsrArchitectureMatrixEntry {
  const detected = detectRuntimeContext();
  const ctx = {
    platform: params?.platform ?? detected.platform,
    arch: params?.arch ?? detected.arch,
    runtime: params?.runtime ?? detected.runtime,
  };
  const hit = ASR_ARCHITECTURE_MATRIX.find(
    (e) => e.platform === ctx.platform && e.arch === ctx.arch && e.runtime === ctx.runtime,
  );
  if (hit) return hit;
  return {
    id: `${ctx.platform}-${ctx.arch}-${ctx.runtime}`,
    platform: ctx.platform,
    arch: ctx.arch,
    runtime: ctx.runtime,
    tier: 'UNKNOWN',
    notes: 'No explicit support row; treat as not inference-ready until proven.',
  };
}

/**
 * Fail-closed: architecture DOCKER_LIMITED / UNSUPPORTED / UNKNOWN cannot report ASR OK
 * even if a process healthz is green.
 */
export function evaluateAsrInferenceReadiness(params: {
  readonly binaryAvailable: boolean;
  readonly verifiedModelCount: number;
  readonly architecture?: AsrArchitectureMatrixEntry;
}): {
  readonly inferenceReady: boolean;
  readonly status: 'OK' | 'DEGRADED' | 'NOT_READY';
  readonly blockers: readonly string[];
  readonly architecture: AsrArchitectureMatrixEntry;
} {
  const architecture = params.architecture ?? resolveAsrArchitectureSupport();
  const blockers: string[] = [];
  if (
    architecture.tier === 'DOCKER_LIMITED' ||
    architecture.tier === 'UNSUPPORTED' ||
    architecture.tier === 'UNKNOWN'
  ) {
    blockers.push(`ASR_ARCH_${architecture.tier}`);
  }
  if (!params.binaryAvailable) blockers.push('SHERPA_RUNTIME_BINARY_NOT_INSTALLED');
  if (params.verifiedModelCount <= 0) blockers.push('VERIFIED_LOCAL_MODEL_NOT_INSTALLED');
  const inferenceReady = blockers.length === 0;
  let status: 'OK' | 'DEGRADED' | 'NOT_READY' = 'DEGRADED';
  if (inferenceReady) status = 'OK';
  else if (
    blockers.some((b) =>
      b === 'ASR_ARCH_DOCKER_LIMITED' || b === 'ASR_ARCH_UNSUPPORTED' || b === 'ASR_ARCH_UNKNOWN',
    )
  ) {
    status = 'NOT_READY';
  }
  return {
    inferenceReady,
    status,
    blockers,
    architecture,
  };
}
