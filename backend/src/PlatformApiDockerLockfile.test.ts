import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const BACKEND = join(import.meta.dirname, '..');
const ROOT = join(BACKEND, '..');
const LOCK = join(BACKEND, 'package-lock.json');
const DOCKERFILE = join(BACKEND, 'Dockerfile.platform-api');

test('AC-06-009: backend/package-lock.json exists and matches package.json name', () => {
  assert.ok(existsSync(LOCK), 'backend/package-lock.json must be committed');
  const lock = JSON.parse(readFileSync(LOCK, 'utf8')) as {
    name?: string;
    packages?: Record<string, { name?: string }>;
  };
  const pkg = JSON.parse(readFileSync(join(BACKEND, 'package.json'), 'utf8')) as { name: string };
  assert.equal(lock.name ?? lock.packages?.['']?.name, pkg.name);
  const docker = readFileSync(DOCKERFILE, 'utf8');
  assert.match(docker, /npm ci/);
  assert.doesNotMatch(docker, /npm install(?!.*ci)/);
});

test('AC-06-009: docker build with npm ci succeeds from clean context', () => {
  if (!existsSync(LOCK)) {
    assert.fail('lockfile missing');
  }
  const docker = spawnSync('docker', ['version'], { encoding: 'utf8' });
  if (docker.status !== 0) {
    // Fall back: validate lock installs via npm ci in an isolated temp copy of backend manifests.
    const tmp = join(ROOT, '.tmp-aud06-npmci');
    spawnSync('rm', ['-rf', tmp], { encoding: 'utf8' });
    spawnSync('mkdir', ['-p', tmp], { encoding: 'utf8' });
    spawnSync('cp', [join(BACKEND, 'package.json'), join(BACKEND, 'package-lock.json'), tmp], {
      encoding: 'utf8',
    });
    const env = { ...process.env };
    delete env.NODE_OPTIONS;
    const ci = spawnSync('npm', ['ci', '--omit=dev', '--ignore-scripts'], {
      cwd: tmp,
      encoding: 'utf8',
      timeout: 180_000,
      env,
    });
    assert.equal(ci.status, 0, ci.stderr || ci.stdout);
    console.log('AC-06-009 npm ci evidence (docker unavailable):', (ci.stdout || '').slice(-400));
    return;
  }

  const build = spawnSync(
    'docker',
    [
      'build',
      '-f',
      'backend/Dockerfile.platform-api',
      '-t',
      'audiocode-platform-api:aud06',
      '.',
    ],
    {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 600_000,
      env: { ...process.env, NODE_OPTIONS: '' },
    },
  );
  assert.equal(build.status, 0, build.stderr || build.stdout);
  console.log('AC-06-009 docker build evidence:', (build.stdout || build.stderr || '').slice(-600));
});
