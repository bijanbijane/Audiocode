import test from 'node:test';
import assert from 'node:assert/strict';
import {gunzipSync, gzipSync} from 'node:zlib';
import worker, { type Env } from '../../cloudflare/frontend/src/index';

function harness() {
  const calls: { asset?: Request; backend?: Request } = {};
  const wasmBytes = Buffer.from('audiocode-test-wasm-runtime-bytes', 'utf8');
  const compressedWasm = gzipSync(wasmBytes);
  const env: Env = {
    ASSETS: {
      async fetch(request) {
        calls.asset = request;
        if (new URL(request.url).pathname.endsWith('.wasm.gz')) {
          return new Response(compressedWasm, {
            headers: { 'Content-Type': 'application/gzip', 'Content-Length': String(compressedWasm.byteLength) },
          });
        }
        return new Response('<!doctype html><title>AudioCode</title>', {
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      },
    },
    BACKEND: {
      async fetch(request) {
        calls.backend = request;
        return Response.json({ userId: 'usr_test', accessToken: 'signed-token' }, {
          headers: { 'Cache-Control': 'no-store' },
        });
      },
    },
  };
  return { env, calls };
}

test('frontend Worker proxies the same-origin Platform API prefix to the backend service binding', async () => {
  const { env, calls } = harness();
  const request = new Request('https://app.example.test/platform-api/api/v1/auth/login?source=desktop', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer existing-token',
    },
    body: JSON.stringify({ email: 'editor@example.test', password: 'StrongPassword2026!' }),
  });
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 200);
  assert.equal(calls.backend?.url, request.url);
  assert.equal(calls.backend?.headers.get('authorization'), 'Bearer existing-token');
  assert.equal(await response.json().then((body) => (body as { accessToken: string }).accessToken), 'signed-token');
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(response.headers.get('Cross-Origin-Opener-Policy'), 'same-origin');
  assert.equal(response.headers.get('Cross-Origin-Embedder-Policy'), 'credentialless');
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(calls.asset, undefined);
});

test('frontend Worker serves non-API paths from static assets with SPA security headers', async () => {
  const { env, calls } = harness();
  const request = new Request('https://app.example.test/account/settings');
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 200);
  assert.equal(calls.asset?.url, request.url);
  assert.equal(calls.backend, undefined);
  assert.equal(response.headers.get('Content-Type'), 'text/html; charset=utf-8');
  assert.equal(response.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(response.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');
});

test('frontend Worker health endpoint does not invoke asset or backend bindings', async () => {
  const { env, calls } = harness();
  const response = await worker.fetch(new Request('https://app.example.test/healthz'), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { service: 'audiocode-frontend', status: 'ok' });
  assert.equal(calls.asset, undefined);
  assert.equal(calls.backend, undefined);
});

test('frontend Worker fails closed when backend service binding is unavailable', async () => {
  const { env } = harness();
  const unavailable: Env = {
    ...env,
    BACKEND: { async fetch() { throw new Error('service unavailable'); } },
  };
  const response = await worker.fetch(new Request('https://app.example.test/platform-api/api/v1/auth/login'), unavailable);
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: 'PLATFORM_BACKEND_UNAVAILABLE' });
});

test('frontend Worker restores gzip Content-Encoding for oversized ONNX WASM assets', async () => {
  const { env, calls } = harness();
  const response = await worker.fetch(new Request(
    'https://app.example.test/ort/ort-wasm-simd-threaded.jsep.wasm',
  ), env);
  assert.equal(response.status, 200);
  assert.equal(calls.asset?.url, 'https://app.example.test/ort/ort-wasm-simd-threaded.jsep.wasm.gz');
  assert.equal(response.headers.get('Content-Type'), 'application/wasm');
  assert.equal(response.headers.get('Content-Encoding'), 'gzip');
  assert.equal(response.headers.get('Cross-Origin-Resource-Policy'), 'same-origin');
  assert.match(response.headers.get('Cache-Control') ?? '', /no-transform/);
  assert.deepEqual(gunzipSync(Buffer.from(await response.arrayBuffer())), Buffer.from('audiocode-test-wasm-runtime-bytes'));
});

test('frontend Worker rewrites Vite-hashed ORT WASM asset URLs', async () => {
  const { env, calls } = harness();
  const path = '/assets/ort-wasm-simd-threaded.jsep-AbCd1234.wasm';
  const response = await worker.fetch(new Request('https://app.example.test' + path), env);
  assert.equal(response.status, 200);
  assert.equal(calls.asset?.url, 'https://app.example.test' + path + '.gz');
  assert.equal(response.headers.get('Content-Type'), 'application/wasm');
  assert.equal(response.headers.get('Content-Encoding'), 'gzip');
  assert.match(response.headers.get('Cache-Control') ?? '', /no-transform/);
});
