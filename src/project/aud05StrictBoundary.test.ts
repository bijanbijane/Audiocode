import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '../..');

test('AC-05-008: strictNullChecks typecheck passes on AUD-05 boundary modules', () => {
  const result = spawnSync(
    'npx',
    ['tsc', '-p', 'tsconfig.aud05-strict.json', '--pretty', 'false'],
    { cwd: ROOT, encoding: 'utf8', timeout: 120_000 },
  );
  if (result.status !== 0) {
    assert.fail(result.stdout || result.stderr || 'strict boundary typecheck failed');
  }
});

test('AC-05-008: branch-touched AUD-05 modules introduce no new any / as any / body as T', () => {
  const files = [
    'src/project/historyRestoreOrchestration.ts',
    'src/project/journalLoadGuard.ts',
    'src/project/ProjectLifecycleCoordinator.ts',
    'src/utils/indexedTranscriptSearch.ts',
    'src/hamta/HamtaBenchmarkHttpGuards.ts',
    'src/platform/PlatformApiClient.ts',
    'src/platform/PlatformSessionStore.ts',
    'src/utils/studioRouter.ts',
    'src/ui/bootstrap/StudioRootBootstrapper.tsx',
    'src/studio/StudioLabRouterView.tsx',
  ];
  for (const rel of files) {
    const src = readFileSync(join(ROOT, rel), 'utf8');
    assert.doesNotMatch(src, /\bas any\b/, `${rel} contains as any`);
    assert.doesNotMatch(src, /:\s*any\b/, `${rel} contains : any`);
    // Raw unvalidated success cast is forbidden.
    assert.doesNotMatch(
      src,
      /return\s+body\s+as\s+T\b/,
      `${rel} returns unvalidated body as T (use parse helper)`,
    );
    assert.doesNotMatch(src, /\bbody\s+as\s+T\b/, `${rel} contains body as T`);
  }
});
