#!/usr/bin/env node
/**
 * AC-14-013 — Compare deployed Staging gitSha against current-main / approved RC policy.
 * Usage:
 *   node scripts/check-staging-freshness.mjs --expected <sha> --deployed <sha>
 *   node scripts/check-staging-freshness.mjs --fixture path/to/release-manifest.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const allowlist = JSON.parse(
  fs.readFileSync(path.join(root, 'docs/ops/staging-freshness-allowlist.json'), 'utf8'),
);

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--expected') out.expected = argv[++i];
    else if (a === '--deployed') out.deployed = argv[++i];
    else if (a === '--fixture') out.fixture = argv[++i];
  }
  return out;
}

function evaluate(expectedMainSha, deployedGitSha) {
  const expected = (expectedMainSha || '').trim().toLowerCase();
  const deployed = (deployedGitSha || '').trim().toLowerCase();
  if (!expected || expected.length < 7) {
    return { ok: false, reason: 'EXPECTED_MAIN_SHA_MISSING', provesCurrentMainSeo: false };
  }
  if (!deployed || deployed.length < 7) {
    return { ok: false, reason: 'DEPLOYED_GIT_SHA_MISSING', provesCurrentMainSeo: false };
  }
  if (deployed === expected || expected.startsWith(deployed) || deployed.startsWith(expected)) {
    return { ok: true, reason: 'EXACT_MAIN_MATCH', provesCurrentMainSeo: true };
  }
  const approved = (allowlist.approvedReleaseCandidates || []).map((s) => String(s).toLowerCase());
  if (approved.some((rc) => rc === deployed || deployed.startsWith(rc) || rc.startsWith(deployed))) {
    return { ok: true, reason: 'APPROVED_RELEASE_CANDIDATE', provesCurrentMainSeo: false };
  }
  return { ok: false, reason: 'STAGING_STALE_VS_POLICY', provesCurrentMainSeo: false };
}

const args = parseArgs(process.argv);
let expected = args.expected;
let deployed = args.deployed;
if (args.fixture) {
  const manifest = JSON.parse(fs.readFileSync(path.resolve(args.fixture), 'utf8'));
  deployed = manifest.gitSha;
}
if (!expected) {
  try {
    expected = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    expected = '';
  }
}

const result = evaluate(expected, deployed);
const report = {
  policy: allowlist.policy,
  maxCommitDivergence: allowlist.maxCommitDivergence,
  expectedMainSha: expected,
  deployedGitSha: deployed ?? null,
  ...result,
  note: result.provesCurrentMainSeo
    ? 'Staging may validate current-main SEO for this SHA.'
    : 'Policy+gate ready; Staging does NOT prove current-main SEO.',
};
console.log(JSON.stringify(report, null, 2));
if (!result.ok) process.exit(1);
