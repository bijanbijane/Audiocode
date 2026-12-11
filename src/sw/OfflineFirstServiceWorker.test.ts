import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APP_SHELL_CACHE_VERSION,
  APP_SHELL_CRITICAL_ASSETS,
  enforceCrossOriginIsolationHeaders,
  isSafeToActivateNewVersion,
  registerOfflineFirstServiceWorkerListeners,
  shouldBypassShellInterception,
  SwExtendableEventLike,
  SwFetchEventLike,
  SwGlobalScopeLike,
} from './OfflineFirstServiceWorker';

test('enforceCrossOriginIsolationHeaders guarantees COOP/COEP/CORP on cached offline responses while preserving opaque responses', () => {
  const plain = new Response('<html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
  const isolated = enforceCrossOriginIsolationHeaders(plain);

  assert.equal(isolated.headers.get('Cross-Origin-Opener-Policy'), 'same-origin');
  assert.equal(isolated.headers.get('Cross-Origin-Embedder-Policy'), 'require-corp');
  assert.equal(isolated.headers.get('Cross-Origin-Resource-Policy'), 'same-origin');
  assert.equal(isolated.headers.get('Content-Type'), 'text/html');

  const opaqueLike = { status: 0, type: 'opaque' } as unknown as Response;
  assert.equal(enforceCrossOriginIsolationHeaders(opaqueLike), opaqueLike);
});

test('isSafeToActivateNewVersion blocks skipWaiting while project edit locks or AI jobs are held', async () => {
  const unsafeProject = await isSafeToActivateNewVersion({
    query: async () => ({ held: [{ name: 'project_edit_lock_ep1' }] }),
  });
  assert.equal(unsafeProject, false);

  const unsafeAiJob = await isSafeToActivateNewVersion({
    query: async () => ({ held: [{ name: 'ai-job-whisper-chunk-4' }] }),
  });
  assert.equal(unsafeAiJob, false);

  const safeIdle = await isSafeToActivateNewVersion({
    query: async () => ({ held: [{ name: 'unrelated-telemetry-lock' }] }),
  });
  assert.equal(safeIdle, true);
});

test('shouldBypassShellInterception isolates /models/ and /api/ from Service Worker shell caching', () => {
  assert.equal(shouldBypassShellInterception(new URL('https://studio.local/models/whisper-fa.bin')), true);
  assert.equal(shouldBypassShellInterception(new URL('https://studio.local/api/license/verify')), true);
  assert.equal(shouldBypassShellInterception(new URL('https://studio.local/index.html')), false);
});

test('ServiceWorker install/activate lifecycle caches critical shell assets and purges stale caches', async () => {
  const stored = new Map<string, Response>();
  const deletedCaches: string[] = [];
  let skipWaitingCalled = false;
  let claimed = false;

  const listeners = new Map<string, (ev: unknown) => void>();
  const fakeScope: SwGlobalScopeLike = {
    location: { origin: 'https://studio.local' },
    caches: {
      open: async () => ({
        addAll: async (assets) => {
          for (const a of assets) stored.set(a, new Response('ok', { status: 200 }));
        },
        match: async (req) => stored.get(typeof req === 'string' ? req : req.url),
        put: async (req, res) => {
          stored.set(typeof req === 'string' ? req : req.url, res);
        },
      }),
      keys: async () => ['paudio-shell-v1.0.0', APP_SHELL_CACHE_VERSION, 'unrelated-cache'],
      delete: async (k) => {
        deletedCaches.push(k);
        return true;
      },
    },
    clients: {
      claim: async () => {
        claimed = true;
      },
    },
    skipWaiting: async () => {
      skipWaitingCalled = true;
    },
    addEventListener: ((type: string, fn: (ev: unknown) => void) => {
      listeners.set(type, fn);
    }) as SwGlobalScopeLike['addEventListener'],
  };

  registerOfflineFirstServiceWorkerListeners(fakeScope);

  const installWait: Promise<unknown>[] = [];
  listeners.get('install')?.({ waitUntil: (p: Promise<unknown>) => installWait.push(p) });
  await Promise.all(installWait);

  for (const asset of APP_SHELL_CRITICAL_ASSETS) {
    assert.equal(stored.has(asset), true);
  }
  assert.equal(skipWaitingCalled, true);

  const activateWait: Promise<unknown>[] = [];
  listeners.get('activate')?.({ waitUntil: (p: Promise<unknown>) => activateWait.push(p) });
  await Promise.all(activateWait);

  assert.deepEqual(deletedCaches, ['paudio-shell-v1.0.0']);
  assert.equal(claimed, true);
});

test('AC-08-006: /ort/ is NOT shell-bypassed (dedicated ORT offline cache); other API paths still bypass', () => {
  assert.equal(shouldBypassShellInterception(new URL('https://studio.local/ort/ort-wasm.wasm')), false);
  assert.equal(shouldBypassShellInterception(new URL('https://studio.local/platform-api/health')), true);
  assert.equal(shouldBypassShellInterception(new URL('https://studio.local/@vite/client')), true);
  assert.equal(shouldBypassShellInterception(new URL('https://studio.local/src/App.tsx')), true);
  assert.equal(shouldBypassShellInterception(new URL('https://studio.local/node_modules/vite/dist/client.mjs')), true);
  assert.equal(shouldBypassShellInterception(new URL('https://studio.local/fonts/vazirmatn-arabic-400-normal.woff2')), false);
});

test('WASM-F003: isSafeOrtResponseToCache rejects GZIP / bad magic and accepts raw WASM', async () => {
  const { isSafeOrtResponseToCache } = await import('./OfflineFirstServiceWorker');
  const gzip = new Response(new Uint8Array([0x1f, 0x8b, 0x08, 0x00]), { status: 200 });
  const bad = new Response(new Uint8Array([0x00, 0x00, 0x00, 0x00]), { status: 200 });
  const raw = new Response(new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]), {
    status: 200,
  });
  assert.equal(await isSafeOrtResponseToCache('/ort/x.wasm', gzip), false);
  assert.equal(await isSafeOrtResponseToCache('/ort/x.wasm', bad), false);
  assert.equal(await isSafeOrtResponseToCache('/ort/x.wasm', raw), true);
  assert.equal(await isSafeOrtResponseToCache('/ort/x.mjs', gzip), true);
});

test('WASM-F006: resolveOrtCacheName prefers serviceWorkerCacheVersion from manifest', async () => {
  const { resolveOrtCacheName, ORT_OFFLINE_CACHE_VERSION } = await import('./OfflineFirstServiceWorker');
  const name = await resolveOrtCacheName(async () =>
    Response.json({
      serviceWorkerCacheVersion: 'avapardaz-build-ort-1.31.1',
      buildId: 'build',
      ortPackageVersion: '1.31.1',
    }),
  );
  assert.equal(name, 'avapardaz-build-ort-1.31.1');
  const fallback = await resolveOrtCacheName(async () => new Response('nope', { status: 404 }));
  assert.equal(fallback, ORT_OFFLINE_CACHE_VERSION);
});

test('WASM-F003: ORT fetch path does not cache GZIP-labeled WASM bodies', async () => {
  const putKeys: string[] = [];
  const listeners = new Map<string, (ev: unknown) => void>();
  const fakeScope: SwGlobalScopeLike = {
    location: { origin: 'https://studio.local' },
    caches: {
      open: async () => ({
        addAll: async () => {},
        match: async () => undefined,
        put: async (req) => {
          putKeys.push(typeof req === 'string' ? req : req.url);
        },
        delete: async () => true,
      }),
      keys: async () => [],
      delete: async () => true,
    },
    clients: { claim: async () => {} },
    skipWaiting: async () => {},
    addEventListener: ((type: string, fn: (ev: unknown) => void) => {
      listeners.set(type, fn);
    }) as SwGlobalScopeLike['addEventListener'],
  };
  registerOfflineFirstServiceWorkerListeners(fakeScope);
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.includes('release-manifest')) {
        return Response.json({ serviceWorkerCacheVersion: 'avapardaz-test-ort-1.31.1' });
      }
      if (url.endsWith('.wasm')) {
        return new Response(new Uint8Array([0x1f, 0x8b, 0x08, 0x00]), { status: 200 });
      }
      return new Response('ok', { status: 200 });
    };
    let responded: Promise<Response> | undefined;
    listeners.get('fetch')?.({
      request: new Request('https://studio.local/ort/ort-wasm-simd-threaded.jsep.wasm'),
      respondWith: (p: Promise<Response>) => {
        responded = p;
      },
    });
    assert.ok(responded, 'fetch handler must call respondWith');
    const res = await responded;
    assert.equal(res.status, 200);
    assert.deepEqual(putKeys, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('ServiceWorker fetch handler skips caching responses with Cache-Control: no-store or HTTP 206', async () => {
  const putKeys: string[] = [];
  const listeners = new Map<string, (ev: unknown) => void>();

  const fakeScope: SwGlobalScopeLike = {
    location: { origin: 'https://studio.local' },
    caches: {
      open: async () => ({
        addAll: async () => {},
        match: async () => undefined,
        put: async (req) => {
          putKeys.push(typeof req === 'string' ? req : req.url);
        },
      }),
      keys: async () => [],
      delete: async () => true,
    },
    clients: { claim: async () => {} },
    skipWaiting: async () => {},
    addEventListener: ((type: string, fn: (ev: unknown) => void) => {
      listeners.set(type, fn);
    }) as SwGlobalScopeLike['addEventListener'],
  };

  registerOfflineFirstServiceWorkerListeners(fakeScope);

  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.includes('no-store-asset')) {
        return new Response('secret', {
          status: 200,
          headers: { 'Cache-Control': 'no-store' },
        });
      }
      if (url.includes('partial-asset')) {
        return new Response('partial', { status: 206 });
      }
      return new Response('public', { status: 200, headers: { 'Cache-Control': 'public, max-age=3600' } });
    };

    const invokeFetch = async (url: string) => {
      let responded: Promise<Response> | null = null;
      const ev: SwFetchEventLike = {
        request: new Request(url),
        respondWith: (p) => {
          responded = p;
        },
      };
      listeners.get('fetch')?.(ev);
      assert.ok(responded);
      return await responded;
    };

    await invokeFetch('https://studio.local/no-store-asset.js');
    await invokeFetch('https://studio.local/partial-asset.js');
    await invokeFetch('https://studio.local/cacheable-asset.js');

    assert.deepEqual(putKeys, ['https://studio.local/cacheable-asset.js']);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
