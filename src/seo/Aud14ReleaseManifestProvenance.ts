/**
 * AC-14-014 — Release manifest provenance (gitSha, lock digest, attestation gate).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const RELEASE_MANIFEST_REQUIRED_PROVENANCE = [
  'repository',
  'gitSha',
  'gitRef',
  'dirtyState',
  'buildWorkflowRunId',
  'builtAtIso',
  'dependencyLockDigest',
  'manifestDigest',
] as const;

export interface ReleaseManifestProvenance {
  readonly productName: string;
  readonly appVersion: string;
  readonly buildId: string;
  readonly builtAtIso: string;
  readonly repository: string;
  readonly gitSha: string;
  readonly gitRef: string;
  readonly dirtyState: boolean;
  readonly buildWorkflowRunId: string;
  readonly dependencyLockDigest: string;
  readonly manifestDigest: string;
  readonly attestationStatus: 'PRESENT' | 'MISSING_FAIL_CLOSED' | 'LOCAL_DEV';
  readonly assetCount: number;
  readonly totalBytes: number;
  readonly assets: ReadonlyArray<{ path: string; bytes: number; sha256: string }>;
  readonly seoPath: 'B';
  readonly publicReleaseBlocked: true;
}

export function sha256File(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function digestDependencyLocks(repoRoot: string): string {
  const lockPath = path.join(repoRoot, 'package-lock.json');
  if (!fs.existsSync(lockPath)) {
    throw new Error('DEPENDENCY_LOCK_MISSING');
  }
  return sha256File(lockPath);
}

export function captureGitProvenance(repoRoot: string): {
  gitSha: string;
  gitRef: string;
  dirtyState: boolean;
} {
  try {
    const gitSha = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
    }).trim();
    let gitRef = 'DETACHED';
    try {
      gitRef = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
        cwd: repoRoot,
        encoding: 'utf8',
      }).trim();
    } catch {
      /* detached */
    }
    const dirty = execFileSync('git', ['status', '--porcelain'], {
      cwd: repoRoot,
      encoding: 'utf8',
    }).trim();
    return { gitSha, gitRef, dirtyState: dirty.length > 0 };
  } catch {
    throw new Error('GIT_PROVENANCE_UNAVAILABLE');
  }
}

export function assertReleaseManifestProvenance(
  manifest: Partial<ReleaseManifestProvenance>,
): asserts manifest is ReleaseManifestProvenance {
  for (const field of RELEASE_MANIFEST_REQUIRED_PROVENANCE) {
    const v = (manifest as Record<string, unknown>)[field];
    if (v === undefined || v === null || v === '') {
      throw new Error(`RELEASE_MANIFEST_MISSING:${field}`);
    }
  }
  if (typeof manifest.gitSha !== 'string' || !/^[0-9a-f]{7,40}$/i.test(manifest.gitSha)) {
    throw new Error('RELEASE_MANIFEST_BAD_GIT_SHA');
  }
  if (typeof manifest.dependencyLockDigest !== 'string' || !/^[0-9a-f]{64}$/i.test(manifest.dependencyLockDigest)) {
    throw new Error('RELEASE_MANIFEST_BAD_LOCK_DIGEST');
  }
  if (manifest.attestationStatus === 'MISSING_FAIL_CLOSED') {
    throw new Error('RELEASE_MANIFEST_ATTESTATION_MISSING');
  }
}

export function computeManifestDigest(bodyWithoutDigest: Record<string, unknown>): string {
  const clone = { ...bodyWithoutDigest };
  delete clone.manifestDigest;
  const canonical = JSON.stringify(clone);
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function buildReleaseManifestProvenance(params: {
  readonly repoRoot: string;
  readonly assets: ReadonlyArray<{ path: string; bytes: number; sha256: string }>;
  readonly buildId?: string;
  readonly workflowRunId?: string;
  readonly attestationPresent?: boolean;
}): ReleaseManifestProvenance {
  const git = captureGitProvenance(params.repoRoot);
  const dependencyLockDigest = digestDependencyLocks(params.repoRoot);
  const builtAtIso = new Date().toISOString();
  const buildId =
    params.buildId?.trim() ||
    process.env.AVAPARDAZ_BUILD_ID?.trim() ||
    `avp-${builtAtIso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}-web`;
  const buildWorkflowRunId =
    params.workflowRunId?.trim() ||
    process.env.GITHUB_RUN_ID?.trim() ||
    process.env.AVAPARDAZ_WORKFLOW_RUN_ID?.trim() ||
    'local-dev';
  const attestationStatus: ReleaseManifestProvenance['attestationStatus'] =
    params.attestationPresent === true
      ? 'PRESENT'
      : buildWorkflowRunId === 'local-dev'
        ? 'LOCAL_DEV'
        : params.attestationPresent === false
          ? 'MISSING_FAIL_CLOSED'
          : 'LOCAL_DEV';

  const draft: Omit<ReleaseManifestProvenance, 'manifestDigest'> = {
    productName: 'Avapardaz',
    appVersion: '2.0.0-beta.1',
    buildId,
    builtAtIso,
    repository: 'bijanbijane/Audiocode',
    gitSha: git.gitSha,
    gitRef: git.gitRef,
    dirtyState: git.dirtyState,
    buildWorkflowRunId,
    dependencyLockDigest,
    attestationStatus,
    assetCount: params.assets.length,
    totalBytes: params.assets.reduce((s, a) => s + a.bytes, 0),
    assets: [...params.assets],
    seoPath: 'B',
    publicReleaseBlocked: true,
  };
  const manifestDigest = computeManifestDigest(draft as unknown as Record<string, unknown>);
  const full: ReleaseManifestProvenance = { ...draft, manifestDigest };
  assertReleaseManifestProvenance(full);
  return full;
}
