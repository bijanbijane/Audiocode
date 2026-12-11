/**
 * AC-14-013 — Staging freshness vs current-main (fail-closed).
 */
import fs from 'node:fs';
import path from 'node:path';

export interface StagingFreshnessAllowlist {
  readonly schemaVersion: number;
  readonly policy: string;
  readonly maxCommitDivergence: number;
  readonly approvedReleaseCandidates: readonly string[];
}

export interface StagingFreshnessInput {
  readonly expectedMainSha: string;
  readonly deployedGitSha: string | null | undefined;
  readonly allowlist: StagingFreshnessAllowlist;
}

export interface StagingFreshnessResult {
  readonly ok: boolean;
  readonly reason: string;
  readonly provesCurrentMainSeo: boolean;
}

export function loadStagingFreshnessAllowlist(repoRoot: string): StagingFreshnessAllowlist {
  const p = path.join(repoRoot, 'docs/ops/staging-freshness-allowlist.json');
  const raw = JSON.parse(fs.readFileSync(p, 'utf8')) as StagingFreshnessAllowlist;
  if (raw.maxCommitDivergence !== 0) {
    throw new Error('STAGING_FRESHNESS_POLICY_MUST_BE_ZERO_DIVERGENCE');
  }
  return raw;
}

export function evaluateStagingFreshness(input: StagingFreshnessInput): StagingFreshnessResult {
  const expected = (input.expectedMainSha || '').trim().toLowerCase();
  const deployed = (input.deployedGitSha || '').trim().toLowerCase();
  if (!expected || expected.length < 7) {
    return { ok: false, reason: 'EXPECTED_MAIN_SHA_MISSING', provesCurrentMainSeo: false };
  }
  if (!deployed || deployed.length < 7) {
    return {
      ok: false,
      reason: 'DEPLOYED_GIT_SHA_MISSING',
      provesCurrentMainSeo: false,
    };
  }
  if (deployed === expected || expected.startsWith(deployed) || deployed.startsWith(expected)) {
    return { ok: true, reason: 'EXACT_MAIN_MATCH', provesCurrentMainSeo: true };
  }
  const approved = input.allowlist.approvedReleaseCandidates.map((s) => s.toLowerCase());
  if (approved.some((rc) => rc === deployed || deployed.startsWith(rc) || rc.startsWith(deployed))) {
    return {
      ok: true,
      reason: 'APPROVED_RELEASE_CANDIDATE',
      provesCurrentMainSeo: false,
    };
  }
  return {
    ok: false,
    reason: 'STAGING_STALE_VS_POLICY',
    provesCurrentMainSeo: false,
  };
}
