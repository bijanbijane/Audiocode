/**
 * AC-11-001 — Shared release provenance for build manifests and deploy annotations.
 * No secret values; only git metadata + lockfile digests.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '..');

export const REQUIRED_PROVENANCE_FIELDS = [
  'gitSha',
  'gitBranch',
  'gitDirty',
  'builtAtIso',
  'appVersion',
  'buildId',
  'toolchain',
  'lockfileDigest',
];

function tryGit(args) {
  try {
    return execFileSync('git', args, {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

export function sha256File(absPath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(absPath));
  return hash.digest('hex');
}

export function resolveLockfileDigest(repoRoot = REPO_ROOT) {
  const candidates = ['bun.lock', 'package-lock.json', 'backend/package-lock.json'];
  const digests = {};
  for (const rel of candidates) {
    const abs = path.join(repoRoot, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      digests[rel] = sha256File(abs);
    }
  }
  const primary =
    digests['bun.lock'] ??
    digests['package-lock.json'] ??
    digests['backend/package-lock.json'] ??
    null;
  return { primary, digests };
}

export function collectGitProvenance(repoRoot = REPO_ROOT) {
  const sha = tryGit(['-C', repoRoot, 'rev-parse', 'HEAD']);
  const branch = tryGit(['-C', repoRoot, 'rev-parse', '--abbrev-ref', 'HEAD']);
  const dirtyOut = tryGit(['-C', repoRoot, 'status', '--porcelain']);
  const dirty = dirtyOut == null ? true : dirtyOut.length > 0;
  return {
    gitSha: sha || 'UNKNOWN',
    gitBranch: branch || 'UNKNOWN',
    gitDirty: dirty,
  };
}

export function buildReleaseProvenance(params = {}) {
  const git = collectGitProvenance(params.repoRoot ?? REPO_ROOT);
  const locks = resolveLockfileDigest(params.repoRoot ?? REPO_ROOT);
  const builtAtIso = params.builtAtIso ?? new Date().toISOString();
  const buildId =
    params.buildId ??
    (process.env.AVAPARDAZ_BUILD_ID?.trim() ||
      `avp-${builtAtIso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}-web`);
  return {
    ...git,
    builtAtIso,
    appVersion: params.appVersion ?? '2.0.0-beta.1',
    buildId,
    toolchain: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
    },
    lockfileDigest: locks.primary,
    lockfileDigests: locks.digests,
  };
}

/**
 * Normalize AUD-14 Vite manifest aliases onto the AC-11-001 field names so
 * staging deploy annotation and SEO provenance share one contract.
 */
export function normalizeReleaseManifestProvenance(manifest) {
  if (!manifest || typeof manifest !== 'object') {
    return manifest;
  }
  const out = { ...manifest };
  if (out.gitBranch == null && typeof out.gitRef === 'string') {
    out.gitBranch = out.gitRef;
  }
  if (out.gitDirty == null && typeof out.dirtyState === 'boolean') {
    out.gitDirty = out.dirtyState;
  }
  if (out.lockfileDigest == null && typeof out.dependencyLockDigest === 'string') {
    out.lockfileDigest = out.dependencyLockDigest;
  }
  if (out.toolchain == null) {
    out.toolchain = {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      source: 'normalized-from-build-host',
    };
  }
  return out;
}

export function assertReleaseManifestProvenance(manifest) {
  const normalized = normalizeReleaseManifestProvenance(manifest);
  if (!normalized || typeof normalized !== 'object') {
    throw new Error('MANIFEST_MISSING');
  }
  for (const field of REQUIRED_PROVENANCE_FIELDS) {
    if (!(field in normalized) || normalized[field] === undefined || normalized[field] === null) {
      throw new Error(`MANIFEST_MISSING_FIELD:${field}`);
    }
  }
  if (typeof normalized.gitSha !== 'string' || !/^[0-9a-f]{40}$|^UNKNOWN$/i.test(normalized.gitSha)) {
    if (typeof normalized.gitSha !== 'string' || normalized.gitSha.length < 7) {
      throw new Error('MANIFEST_INVALID_GIT_SHA');
    }
  }
  if (typeof normalized.gitDirty !== 'boolean') {
    throw new Error('MANIFEST_INVALID_GIT_DIRTY');
  }
  if (typeof normalized.lockfileDigest !== 'string' || !/^[0-9a-f]{64}$/i.test(normalized.lockfileDigest)) {
    throw new Error('MANIFEST_INVALID_LOCKFILE_DIGEST');
  }
  // Mutate caller's object so deploy annotation sees normalized fields.
  if (manifest && typeof manifest === 'object') {
    Object.assign(manifest, {
      gitBranch: normalized.gitBranch,
      gitDirty: normalized.gitDirty,
      lockfileDigest: normalized.lockfileDigest,
      toolchain: normalized.toolchain,
    });
  }
  return true;
}

export function assertPromotionAllowed(manifest) {
  assertReleaseManifestProvenance(manifest);
  if (manifest.gitDirty === true) {
    throw new Error('PROMOTION_DENIED_DIRTY_TREE');
  }
  if (!manifest.gitSha || manifest.gitSha === 'UNKNOWN') {
    throw new Error('PROMOTION_DENIED_UNKNOWN_SHA');
  }
  return true;
}

/** Cloudflare / Wrangler deploy annotation payload (name-only; no secrets). */
export function buildDeployAnnotation(manifest) {
  assertReleaseManifestProvenance(manifest);
  return {
    gitSha: manifest.gitSha,
    buildId: manifest.buildId,
    appVersion: manifest.appVersion,
    builtAtIso: manifest.builtAtIso,
    message: `audiocode@${manifest.gitSha.slice(0, 12)} build=${manifest.buildId}`,
  };
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('release-provenance.mjs')) {
  const mode = process.argv[2] ?? 'print';
  const provenance = buildReleaseProvenance();
  if (mode === 'annotation') {
    console.log(JSON.stringify(buildDeployAnnotation({ ...provenance, productName: 'Avapardaz' }), null, 2));
  } else {
    console.log(JSON.stringify(provenance, null, 2));
  }
}
