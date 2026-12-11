#!/usr/bin/env node
/**
 * AC-12-001 — Fail-closed observability contract for required workflows.
 * Ensures each required workflow retains diagnostics (always upload / tee / logs path)
 * and that packaging jobs depend on quality gates (failure injection wiring).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

export const REQUIRED_WORKFLOWS = [
  '.github/workflows/ci-quality-gate.yml',
  '.github/workflows/avapardaz-quality-gates.yml',
  '.github/workflows/platform-api-standalone.yml',
];

export function assertWorkflowObservability(yamlText, relPath) {
  const errors = [];
  if (!/upload-artifact@v4/.test(yamlText) && !/actions\/upload-artifact/.test(yamlText)) {
    errors.push(`${relPath}: missing upload-artifact diagnostics`);
  }
  if (!/if:\s*always\(\)/.test(yamlText) && !/if:\s*failure\(\)/.test(yamlText)) {
    errors.push(`${relPath}: missing always()/failure() artifact retention hook`);
  }
  if (!/ci-logs|test-results|junit|diagnostics/i.test(yamlText)) {
    errors.push(`${relPath}: missing diagnostics path (ci-logs/test-results/junit)`);
  }
  if (!/permissions:\s*\n\s*contents:\s*read/.test(yamlText)) {
    errors.push(`${relPath}: expected contents: read default permissions`);
  }
  return errors;
}

export function assertPackagingBlockedByQualityGate(ciQualityYaml) {
  const errors = [];
  if (!/target-specific-release-package-build:/.test(ciQualityYaml)) {
    errors.push('missing target-specific-release-package-build job');
  }
  if (!/needs:[\s\S]*reliability-and-quality-gate/.test(ciQualityYaml)) {
    errors.push('release package job must need reliability-and-quality-gate (failure injection)');
  }
  if (!/signed-release-publish:|release-publish-signed:/.test(ciQualityYaml)) {
    errors.push('missing signed release publish job (AC-12-009)');
  }
  return errors;
}

export function runCiObservabilityGate(root = ROOT) {
  const allErrors = [];
  for (const rel of REQUIRED_WORKFLOWS) {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) {
      allErrors.push(`MISSING_WORKFLOW:${rel}`);
      continue;
    }
    const text = fs.readFileSync(abs, 'utf8');
    allErrors.push(...assertWorkflowObservability(text, rel));
  }
  const ciQg = fs.readFileSync(path.join(root, '.github/workflows/ci-quality-gate.yml'), 'utf8');
  allErrors.push(...assertPackagingBlockedByQualityGate(ciQg));
  const report = {
    ok: allErrors.length === 0,
    checkedAtIso: new Date().toISOString(),
    requiredWorkflows: REQUIRED_WORKFLOWS,
    errors: allErrors,
    liveRunRequirements: [
      'GITHUB_TOKEN (default) for actions/checkout + upload-artifact',
      'No Cloudflare deploy token required for observability gate',
      'Optional: CLOUDFLARE_API_TOKEN only for staging deploy workflow',
    ],
  };
  const outDir = path.join(root, 'ci-logs');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'ci-observability-gate.json'), JSON.stringify(report, null, 2));
  if (!report.ok) {
    throw new Error(`CI_OBSERVABILITY_GATE_FAILED:\n${allErrors.join('\n')}`);
  }
  return report;
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    console.log(JSON.stringify(runCiObservabilityGate(), null, 2));
  } catch (e) {
    console.error(String(e?.message || e));
    process.exit(1);
  }
}
