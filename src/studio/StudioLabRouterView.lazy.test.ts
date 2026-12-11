import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = join(import.meta.dirname, '../..');

test('AC-05-007: StudioLabRouterView uses React.lazy for HamtaBenchmarkView', () => {
  const src = readFileSync(join(ROOT, 'src/studio/StudioLabRouterView.tsx'), 'utf8');
  assert.match(src, /lazy\s*\(/);
  assert.match(src, /import\('\.\.\/components\/hamta\/HamtaBenchmarkView'\)/);
  assert.doesNotMatch(
    src,
    /import\s+\{\s*HamtaBenchmarkView\s*\}\s+from\s+'\.\.\/components\/hamta\/HamtaBenchmarkView'/,
  );
  assert.match(src, /data-testid="lab-lazy-loading"/);
});

test('AC-05-007: production build puts HamtaBenchmarkView in async chunk (not entry)', () => {
  const distDir = join(ROOT, 'dist');
  const assetsDir = join(distDir, 'assets');
  const build = spawnSync('npx', ['vite', 'build'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'production' },
    timeout: 180_000,
  });
  if (build.status !== 0) {
    assert.fail(`vite build failed: ${build.stderr || build.stdout}`);
  }
  assert.ok(existsSync(assetsDir), 'dist/assets missing after build');

  const files = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  const hamtaViewChunks = files.filter((f) => /^HamtaBenchmarkView-.+\.js$/.test(f));
  assert.ok(
    hamtaViewChunks.length >= 1,
    `expected dedicated HamtaBenchmarkView-* async chunk; assets=${files.filter((f) => /Hamta|Lab|index/i.test(f)).join(',')}`,
  );

  const entryFiles = files.filter((f) => /^index-.+\.js$/.test(f));
  assert.ok(entryFiles.length >= 1, 'missing index entry chunk');

  const entryBody = entryFiles.map((f) => readFileSync(join(assetsDir, f), 'utf8')).join('\n');
  const asyncBody = hamtaViewChunks
    .map((f) => readFileSync(join(assetsDir, f), 'utf8'))
    .join('\n');

  // Entry may reference the dynamic import path; the view implementation lives in the async chunk.
  assert.match(entryBody, /HamtaBenchmarkView-[A-Za-z0-9_-]+\.js/);
  assert.ok(asyncBody.length > 20_000, `async Hamta chunk too small: ${asyncBody.length}`);
  // Implementation marker present in async module, absent from entry (only import() stub there).
  assert.equal(entryBody.includes('/api/v1/benchmark/hamta/inventory'), false);
  assert.equal(asyncBody.includes('/api/v1/benchmark/hamta/inventory') || asyncBody.includes('inventory'), true);

  const evidence = {
    hamtaViewChunks,
    entryFiles,
    asyncBytes: asyncBody.length,
    entryBytes: entryBody.length,
  };
  console.log('AC-05-007 bundle evidence:', JSON.stringify(evidence));
  assert.ok(evidence.hamtaViewChunks.length >= 1);
});
