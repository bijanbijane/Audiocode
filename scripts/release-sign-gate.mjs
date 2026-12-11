#!/usr/bin/env node
/**
 * AC-12-009 — Signed retained release artifact chain (fail-closed).
 * Unsigned internal packages may exist; publish/final release requires signature + SBOM + provenance.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

export const REQUIRED_RELEASE_SECRET_NAMES = [
  'AUDIOCODE_RELEASE_SIGNING_KEY',
  'AUDIOCODE_RELEASE_SIGNING_CERT',
];

export function buildReleaseProvenanceBundle(params = {}) {
  let gitSha = params.gitSha;
  if (!gitSha) {
    try {
      gitSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
    } catch {
      gitSha = 'UNKNOWN';
    }
  }
  const artifactBytes = params.artifactBytes ?? Buffer.from('internal-unsigned-placeholder');
  const artifactSha256 = crypto.createHash('sha256').update(artifactBytes).digest('hex');
  const sbom = params.sbom ?? {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    version: 1,
    metadata: { component: { name: 'audiocode', version: params.appVersion ?? '2.0.0-beta.1' } },
  };
  return {
    schemaVersion: 1,
    gitSha,
    buildId: params.buildId ?? `aud12-${gitSha.slice(0, 12)}`,
    appVersion: params.appVersion ?? '2.0.0-beta.1',
    artifactSha256,
    sbom,
    signature: params.signature ?? null,
    provenanceAttestation: params.provenanceAttestation ?? null,
    builtAtIso: params.builtAtIso ?? new Date().toISOString(),
  };
}

export function assertSignedReleasePublishAllowed(bundle, env = process.env) {
  const errors = [];
  if (!bundle || typeof bundle !== 'object') errors.push('BUNDLE_MISSING');
  if (!bundle?.gitSha || bundle.gitSha === 'UNKNOWN') errors.push('GIT_SHA_UNKNOWN');
  if (!bundle?.artifactSha256 || !/^[0-9a-f]{64}$/i.test(bundle.artifactSha256)) {
    errors.push('ARTIFACT_HASH_MISSING');
  }
  if (!bundle?.sbom) errors.push('SBOM_MISSING');
  if (!bundle?.signature) errors.push('SIGNATURE_MISSING');
  if (!bundle?.provenanceAttestation) errors.push('PROVENANCE_ATTESTATION_MISSING');
  for (const name of REQUIRED_RELEASE_SECRET_NAMES) {
    if (!env[name]) errors.push(`SECRET_MISSING:${name}`);
  }
  if (errors.length) {
    throw new Error(`RELEASE_PUBLISH_DENIED:${errors.join(',')}`);
  }
  return { ok: true, gitSha: bundle.gitSha, artifactSha256: bundle.artifactSha256 };
}

/** Dry-run mode: validates contract without requiring live secrets when AUDIOCODE_RELEASE_DRY_RUN=1 */
export function runReleaseSignGate(options = {}) {
  const dryRun = options.dryRun ?? process.env.AUDIOCODE_RELEASE_DRY_RUN === '1';
  const mode = options.mode ?? (dryRun ? 'dry-run' : 'publish');
  const bundle = options.bundle ?? buildReleaseProvenanceBundle(options);
  if (mode === 'dry-run') {
    const report = {
      ok: true,
      mode: 'dry-run',
      requiredSecretNames: REQUIRED_RELEASE_SECRET_NAMES,
      bundlePreview: {
        gitSha: bundle.gitSha,
        artifactSha256: bundle.artifactSha256,
        hasSbom: Boolean(bundle.sbom),
        hasSignature: Boolean(bundle.signature),
        hasProvenance: Boolean(bundle.provenanceAttestation),
      },
      note: 'Publish job must call assertSignedReleasePublishAllowed and fail closed without signature/secrets.',
    };
    const outDir = path.join(ROOT, 'ci-logs');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'release-sign-gate-dry-run.json'), JSON.stringify(report, null, 2));
    return report;
  }
  return assertSignedReleasePublishAllowed(bundle, options.env ?? process.env);
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const mode = process.argv[2] ?? 'dry-run';
  try {
    if (mode === 'publish') {
      console.log(JSON.stringify(runReleaseSignGate({ mode: 'publish' }), null, 2));
    } else if (mode === 'inject-fail') {
      // Controlled red: publish without signature must fail
      assertSignedReleasePublishAllowed(buildReleaseProvenanceBundle({ signature: null }));
    } else {
      console.log(JSON.stringify(runReleaseSignGate({ mode: 'dry-run' }), null, 2));
    }
  } catch (e) {
    console.error(String(e?.message || e));
    process.exit(1);
  }
}
