import { defineConfig } from 'vitest/config';
import { execFileSync } from 'node:child_process';

function gitSha(): string {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'UNKNOWN';
  }
}

/**
 * AC-12-006 — Focused critical-module coverage gate (fail-closed, nonzero thresholds).
 */
export default defineConfig({
  test: {
    setupFiles: ['./scripts/test-env.cjs'],
    include: ['src/quality-gate/**/*.spec.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    coverage: {
      provider: 'v8',
      reportsDirectory: './coverage',
      reporter: ['text', 'json-summary', 'lcov'],
      reportOnFailure: true,
      include: [
        'src/quality-gate/AutomatedQualityGateRunner.ts',
        'src/quality-gate/EndToEndArchitectureComplianceSuite.ts',
        'src/quality-gate/ReleaseReadinessSignOffAuditor.ts',
      ],
      exclude: ['**/*.test.ts', '**/*.spec.ts', '**/node_modules/**'],
      thresholds: {
        lines: 70,
        functions: 55,
        branches: 45,
        statements: 70,
      },
    },
    env: {
      AUD12_COVERAGE_GIT_SHA: gitSha(),
    },
  },
});
