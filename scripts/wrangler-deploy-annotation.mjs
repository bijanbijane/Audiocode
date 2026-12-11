#!/usr/bin/env node
/**
 * AC-11-001 — Emit Wrangler-compatible deploy message from release provenance.
 * Usage: node scripts/wrangler-deploy-annotation.mjs [path/to/release-manifest.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  assertReleaseManifestProvenance,
  assertPromotionAllowed,
  buildDeployAnnotation,
  buildReleaseProvenance,
} from './release-provenance.mjs';

const manifestPath = process.argv[2];
let manifest;
if (manifestPath) {
  manifest = JSON.parse(fs.readFileSync(path.resolve(manifestPath), 'utf8'));
} else {
  manifest = { productName: 'Avapardaz', ...buildReleaseProvenance() };
}
assertReleaseManifestProvenance(manifest);
if (process.env.AUDIOCODE_REQUIRE_CLEAN_TREE === '1') {
  assertPromotionAllowed(manifest);
}
const annotation = buildDeployAnnotation(manifest);
process.stdout.write(annotation.message);
if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(
    process.env.GITHUB_OUTPUT,
    `deploy_annotation=${annotation.message}\ngit_sha=${annotation.gitSha}\nbuild_id=${annotation.buildId}\n`,
  );
}
