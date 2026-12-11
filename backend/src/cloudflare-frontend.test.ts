import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import worker, { type Env } from '../../cloudflare/frontend/src/index';

/** Minimal bytes beginning with WASM magic 00 61 73 6d (F001/F002 contract). */
function makeRawWasmFixture(): Uint8Array {
  const bytes = new Uint8Array(64);
  bytes[0] = 0x00;
  bytes[1] = 0x61;
  bytes[2] = 0x73;
  bytes[3] = 0x6d;
  bytes[4] = 0x01;
  for (let i = 8; i < bytes.length; i++) bytes[i] = i & 0xff;
  return bytes;
}

function harness() {
  const calls: { asset?: Request; wasmGz?: Request; backend?: Request } = {};
  const wasmBytes = makeRawWasmFixture();
  const compressedWasm = gzipSync(Buffer.from(wasmBytes));
  const env: Env = {
    ASSETS: {
      async fetch(request) {
        calls.asset = request;
        const pathname = new URL(request.url).pathname;
        if (pathname.endsWith('.wasm.gz')) {
          calls.wasmGz = request;
          return new Response(compressedWasm, {
            headers: { 'Content-Type': 'application/gzip', 'Content-Length': String(compressedWasm.byteLength) },
          });
        }
        if (pathname.endsWith('/release-manifest.json') || pathname.endsWith('/ort-wasm-integrity.json')) {
          return new Response('{}', { headers: { 'Content-Type': 'application/json' } });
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
  return { env, calls, wasmBytes };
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

test('frontend Worker serves known account SPA paths with security headers', async () => {
  const { env, calls } = harness();
  const request = new Request('https://app.example.test/account/profile');
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 200);
  // Known app HTML routes are served via /index.html SPA shell (AUD-ADM-012 allowlist).
  assert.equal(calls.asset?.url, 'https://app.example.test/index.html');
  assert.equal(calls.backend, undefined);
  assert.equal(response.headers.get('Content-Type'), 'text/html; charset=utf-8');
  assert.equal(response.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(response.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');
});

test('frontend Worker health endpoint does not invoke asset or backend bindings', async () => {
  const { env, calls } = harness();
  const response = await worker.fetch(new Request('https://app.example.test/healthz'), env);
  assert.equal(response.status, 200);
  const body = await response.json() as { service: string; status: string };
  assert.equal(body.service, 'audiocode-frontend');
  assert.equal(body.status, 'ok');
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

test('frontend Worker gunzips ORT WASM once and returns raw application/wasm (WASM-F001)', async () => {
  const { env, calls, wasmBytes } = harness();
  const response = await worker.fetch(new Request(
    'https://app.example.test/ort/ort-wasm-simd-threaded.jsep.wasm',
  ), env);
  assert.equal(response.status, 200);
  assert.equal(calls.wasmGz?.url, 'https://app.example.test/ort/ort-wasm-simd-threaded.jsep.wasm.gz');
  assert.equal(calls.wasmGz?.headers.get('Accept-Encoding'), 'identity');
  assert.equal(response.headers.get('Content-Type'), 'application/wasm');
  assert.equal(response.headers.get('Content-Encoding'), null);
  assert.equal(response.headers.get('Cross-Origin-Resource-Policy'), 'same-origin');
  assert.equal(response.headers.get('X-Avapardaz-Wasm-Representation'), 'raw');
  const body = new Uint8Array(await response.arrayBuffer());
  assert.deepEqual(body.slice(0, 4), new Uint8Array([0x00, 0x61, 0x73, 0x6d]));
  assert.deepEqual(body, wasmBytes);
});

test('frontend Worker rewrites Vite-hashed ORT WASM asset URLs to raw WASM', async () => {
  const { env, calls, wasmBytes } = harness();
  const path = '/assets/ort-wasm-simd-threaded.jsep-AbCd1234.wasm';
  const response = await worker.fetch(new Request('https://app.example.test' + path), env);
  assert.equal(response.status, 200);
  assert.equal(calls.wasmGz?.url, 'https://app.example.test' + path + '.gz');
  assert.equal(calls.wasmGz?.headers.get('Accept-Encoding'), 'identity');
  assert.equal(response.headers.get('Content-Type'), 'application/wasm');
  assert.equal(response.headers.get('Content-Encoding'), null);
  const body = new Uint8Array(await response.arrayBuffer());
  assert.deepEqual(body.slice(0, 4), new Uint8Array([0x00, 0x61, 0x73, 0x6d]));
  assert.deepEqual(body, wasmBytes);
});
