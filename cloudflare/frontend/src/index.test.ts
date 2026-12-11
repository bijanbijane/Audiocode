import assert from 'node:assert/strict';
import test from 'node:test';

import worker, { type Env } from './index.ts';

function proxyEnv() {
  let forwarded: Request | undefined;
  const env = {
    ASSETS: {
      async fetch(request: Request) {
        return new Response('asset:' + new URL(request.url).pathname, { status: 200 });
      },
    },
    BACKEND: {
      async fetch(request: Request) {
        forwarded = request;
        return new Response('backend:' + new URL(request.url).pathname, { status: 200 });
      },
    },
  } as Env;
  return {
    env,
    forwarded: () => forwarded,
  };
}

test('frontend preserves every verified platform API path', async () => {
  const paths = [
    '/platform-api/api/v1/auth/register',
    '/platform-api/api/v1/auth/login',
    '/platform-api/api/v1/auth/me',
    '/platform-api/api/v1/crypto/public-key',
    '/platform-api/api/v1/usage/events',
    '/platform-api/api/v1/errors/report',
    '/platform-api/api/v1/license/lease',
  ];
  for (const path of paths) {
    const { env, forwarded } = proxyEnv();
    const response = await worker.fetch(new Request('https://frontend.test' + path, {
      method: path.endsWith('/auth/register') || path.endsWith('/auth/login') ||
        path.endsWith('/usage/events') || path.endsWith('/errors/report') ||
        path.endsWith('/license/lease') ? 'POST' : 'GET',
    }), env);
    assert.equal(response.status, 200, path);
    assert.equal(new URL(forwarded()?.url ?? '').pathname, path);
  }
});

test('frontend health route is handled locally and wrong API paths stay off assets', async () => {
  const { env } = proxyEnv();
  const health = await worker.fetch(new Request('https://frontend.test/healthz'), env);
  assert.equal(health.status, 200);
  const healthBody = await health.json() as Record<string, unknown>;
  assert.equal(healthBody.service, 'audiocode-frontend');
  assert.equal(healthBody.status, 'ok');
  assert.equal(healthBody.readinessStatus, 'HEALTHY');
  assert.equal(healthBody.backendReadinessClaimed, false);
  assert.equal(healthBody.contractVersion, 'aud14-seo-v1');
  assert.equal(health.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(health.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(health.headers.get('Cross-Origin-Opener-Policy'), 'same-origin');
  assert.equal(health.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');

  const wrong = await worker.fetch(new Request('https://frontend.test/platform-api/api/v1/auth/sign-up'), env);
  assert.equal(wrong.status, 200);
  assert.equal(await wrong.text(), 'backend:/platform-api/api/v1/auth/sign-up');
});
