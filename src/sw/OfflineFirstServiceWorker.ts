/**
 * Offline-First Atomic Service Worker with COOP/COEP Guarantee (Architecture Doc & Mission 09)
 * - Precaches critical App Shell assets atomically.
 * - Guarantees Cross-Origin-Opener-Policy & Cross-Origin-Embedder-Policy on cached/offline responses
 *   so SharedArrayBuffer remains operational when the user launches offline.
 * - Strictly bypasses /models/, /api/, /v1/, Range audio streams, private blobs, and external origins.
 * - Queries navigator.locks before skipWaiting() to avoid updating mid-edit or during active AI/render jobs.
 * - Protects existing working caches against storage quota failures during update installation.
 */

export const APP_SHELL_CACHE_VERSION = 'paudio-shell-v1.3.2';

export const APP_SHELL_CRITICAL_ASSETS: readonly string[] = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/asr-stream-worklet.js',
  '/fonts/vazirmatn-arabic-400-normal.woff2',
  '/fonts/vazirmatn-arabic-500-normal.woff2',
  '/fonts/vazirmatn-arabic-600-normal.woff2',
  '/fonts/vazirmatn-arabic-700-normal.woff2',
  '/fonts/vazirmatn-latin-400-normal.woff2',
  '/fonts/vazirmatn-latin-500-normal.woff2',
  '/fonts/vazirmatn-latin-600-normal.woff2',
  '/fonts/vazirmatn-latin-700-normal.woff2',
  '/fonts/jetbrains-mono-latin-400-normal.woff2',
  '/fonts/jetbrains-mono-latin-500-normal.woff2',
  '/fonts/jetbrains-mono-latin-600-normal.woff2',
  '/fonts/jetbrains-mono-latin-700-normal.woff2',
];

export interface LockSnapshotEntryLike {
  readonly name?: string;
}

export interface LockManagerLike {
  query?: () => Promise<{ readonly held?: readonly LockSnapshotEntryLike[] }>;
}

export interface SwCacheLike {
  addAll(requests: readonly string[]): Promise<void>;
  match(request: Request | string): Promise<Response | undefined>;
  put(request: Request | string, response: Response): Promise<void>;
  delete?(request: Request | string): Promise<boolean>;
}

export interface SwCacheStorageLike {
  open(cacheName: string): Promise<SwCacheLike>;
  keys(): Promise<string[]>;
  delete(cacheName: string): Promise<boolean>;
}

export interface SwExtendableEventLike {
  waitUntil(promise: Promise<unknown>): void;
}

export interface SwFetchEventLike {
  readonly request: Request;
  respondWith(responsePromise: Promise<Response>): void;
}

export interface SwMessageEventLike {
  readonly data?: { readonly type?: string; readonly activeCriticalTasks?: readonly string[] };
  waitUntil?(promise: Promise<unknown>): void;
}

export interface SwGlobalScopeLike {
  readonly location: { readonly origin: string };
  readonly caches: SwCacheStorageLike;
  readonly clients: { claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', listener: (event: SwExtendableEventLike) => void): void;
  addEventListener(type: 'fetch', listener: (event: SwFetchEventLike) => void): void;
  addEventListener(type: 'message', listener: (event: SwMessageEventLike) => void): void;
}

/** AC-08-006 / WASM-F006: default ORT cache; release-manifest buildId overrides at runtime. */
export const ORT_OFFLINE_CACHE_VERSION = 'avapardaz-ort-v1.31.1';

const ORT_WASM_MAGIC = new Uint8Array([0x00, 0x61, 0x73, 0x6d]);
const ORT_GZIP_MAGIC = new Uint8Array([0x1f, 0x8b]);

export function isOrtOfflineAssetPath(pathname: string): boolean {
  return pathname === '/ort' || pathname.startsWith('/ort/');
}

function bytesStartWith(bytes: Uint8Array, magic: Uint8Array): boolean {
  if (bytes.byteLength < magic.byteLength) return false;
  for (let i = 0; i < magic.byteLength; i++) {
    if (bytes[i] !== magic[i]) return false;
  }
  return true;
}

/** WASM-F003: only cache verified raw WASM (reject nested GZIP / HTML / empty). */
export async function isSafeOrtResponseToCache(
  pathname: string,
  response: Response,
): Promise<boolean> {
  if (!response || !response.ok || response.status === 206) return false;
  if (!/\.wasm$/i.test(pathname)) return true;
  try {
    const buf = new Uint8Array(await response.clone().arrayBuffer());
    if (buf.byteLength === 0) return false;
    if (bytesStartWith(buf, ORT_GZIP_MAGIC)) return false;
    if (!bytesStartWith(buf, ORT_WASM_MAGIC)) return false;
    return true;
  } catch {
    return false;
  }
}

/** WASM-F006: prefer release-scoped cache identity from release-manifest.json. */
export async function resolveOrtCacheName(
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  try {
    const res = await fetchFn('/release-manifest.json', { cache: 'no-store' });
    if (!res.ok) return ORT_OFFLINE_CACHE_VERSION;
    const manifest = (await res.json()) as {
      serviceWorkerCacheVersion?: string;
      buildId?: string;
      ortPackageVersion?: string;
    };
    if (typeof manifest.serviceWorkerCacheVersion === 'string' && manifest.serviceWorkerCacheVersion) {
      return manifest.serviceWorkerCacheVersion;
    }
    if (typeof manifest.buildId === 'string' && manifest.buildId) {
      const ortVer =
        typeof manifest.ortPackageVersion === 'string' && manifest.ortPackageVersion
          ? manifest.ortPackageVersion
          : '1.31.1';
      return `avapardaz-${manifest.buildId}-ort-${ortVer}`;
    }
  } catch {
    /* fall through */
  }
  return ORT_OFFLINE_CACHE_VERSION;
}

/**
 * Model chunks (/models/), API endpoints (/api/, /v1/), and private audio downloads
 * must never be intercepted or served from static app shell cache.
 * Note: /ort/ is intentionally NOT bypassed (AC-08-006) — handled by ORT offline package cache.
 */
export function shouldBypassShellInterception(
  url: URL,
  origin?: string,
  requestHeaders?: Headers,
): boolean {
  if (isOrtOfflineAssetPath(url.pathname)) {
    return false;
  }
  if (
    url.pathname.startsWith('/models/') ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/v1/') ||
    url.pathname.startsWith('/platform-api/') ||
    url.pathname.startsWith('/@vite/') ||
    url.pathname.startsWith('/@fs/') ||
    url.pathname.startsWith('/@id/') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/node_modules/')
  ) {
    return true;
  }

  // Never cache partial/Range media requests or user-exported audio downloads
  if (requestHeaders?.has('range')) {
    return true;
  }
  if (/\.(wav|rf64|mp3|ogg|flac|m4a|opus|aac)$/i.test(url.pathname)) {
    return true;
  }

  // Never intercept cross-origin third-party requests (strict Local-First boundary)
  if (origin && url.origin !== origin && !url.pathname.endsWith('.wasm')) {
    return true;
  }

  return false;
}

/**
 * Injects Cross-Origin Isolation headers onto cached or fetched responses
 * so window.crossOriginIsolated stays true in full offline mode.
 */
export function enforceCrossOriginIsolationHeaders(response: Response): Response {
  if (response.status === 0 || response.type === 'opaque') {
    return response;
  }

  const headers = new Headers(response.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Checks Web Locks state so atomic updates never replace the active worker while a project,
 * transcription, rendering, export, or model installation job is running.
 */
export async function isSafeToActivateNewVersion(
  locksApi?: LockManagerLike,
): Promise<boolean> {
  const api =
    locksApi ??
    (typeof navigator !== 'undefined' && 'locks' in navigator
      ? (navigator.locks as unknown as LockManagerLike)
      : undefined);

  if (!api?.query) return true;

  const state = await api.query();
  const heldLocks = state.held ?? [];

  const hasActiveProjectOrAiJob = heldLocks.some(
    (lock) =>
      Boolean(lock.name?.startsWith('project_edit_lock_')) ||
      Boolean(lock.name?.startsWith('avapardaz-')) ||
      Boolean(lock.name?.startsWith('ai-job-')) ||
      Boolean(lock.name?.startsWith('render-job-')) ||
      Boolean(lock.name?.startsWith('model-install-')),
  );

  return !hasActiveProjectOrAiJob;
}

export function registerOfflineFirstServiceWorkerListeners(scope: SwGlobalScopeLike): void {
  scope.addEventListener('install', (event: SwExtendableEventLike) => {
    event.waitUntil(
      (async () => {
        const cache = await scope.caches.open(APP_SHELL_CACHE_VERSION);
        try {
          await cache.addAll(APP_SHELL_CRITICAL_ASSETS);
        } catch (err) {
          // Do not delete existing working caches on quota/network failure during install
          throw err;
        }

        const canActivateImmediately = await isSafeToActivateNewVersion();
        if (canActivateImmediately) {
          await scope.skipWaiting();
        }
      })(),
    );
  });

  scope.addEventListener('activate', (event: SwExtendableEventLike) => {
    event.waitUntil(
      (async () => {
        const keys = await scope.caches.keys();
        for (const key of keys) {
          if (key.startsWith('paudio-shell-') && key !== APP_SHELL_CACHE_VERSION) {
            await scope.caches.delete(key);
          }
        }
        await scope.clients.claim();
      })(),
    );
  });

  scope.addEventListener('fetch', (event: SwFetchEventLike) => {
    const { request } = event;
    if (request.method !== 'GET') return;

    const url = new URL(request.url);
    // AC-08-006 / WASM-F003 / WASM-F006: release-scoped ORT cache + validate-before-cache.
    if (isOrtOfflineAssetPath(url.pathname)) {
      event.respondWith(
        (async () => {
          const cacheName = await resolveOrtCacheName();
          const ortCache = await scope.caches.open(cacheName);
          let cached = await ortCache.match(request);
          if (cached) {
            const cachedOk = await isSafeOrtResponseToCache(url.pathname, cached.clone());
            if (!cachedOk) {
              try {
                await ortCache.delete?.(request);
              } catch {
                /* ignore */
              }
              cached = undefined;
            }
          }
          if (cached) {
            return enforceCrossOriginIsolationHeaders(cached);
          }
          try {
            const networkResponse = await fetch(request);
            if (await isSafeOrtResponseToCache(url.pathname, networkResponse)) {
              try {
                await ortCache.put(request, networkResponse.clone());
              } catch {
                /* quota */
              }
            }
            try {
              const keys = await scope.caches.keys();
              for (const key of keys) {
                if (/^avapardaz-ort-v?\d/.test(key) && key !== cacheName) {
                  await scope.caches.delete(key);
                }
              }
            } catch {
              /* ignore migration errors */
            }
            return enforceCrossOriginIsolationHeaders(networkResponse);
          } catch {
            return enforceCrossOriginIsolationHeaders(
              new Response('ORT_ASSET_MISSING: offline ORT package incomplete.', {
                status: 503,
                statusText: 'Service Unavailable',
                headers: { 'X-Avapardaz-Error': 'ORT_ASSET_MISSING' },
              }),
            );
          }
        })(),
      );
      return;
    }

    if (shouldBypassShellInterception(url, scope.location.origin, request.headers)) {
      return;
    }

    event.respondWith(
      (async () => {
        const cache = await scope.caches.open(APP_SHELL_CACHE_VERSION);

        try {
          const networkResponse = await fetch(request);
          const cacheControl = (networkResponse.headers.get('Cache-Control') ?? '').toLowerCase();
          const isCacheableResponse =
            networkResponse.ok &&
            networkResponse.status !== 206 &&
            networkResponse.type !== 'opaque' &&
            !cacheControl.includes('no-store');
          if (
            isCacheableResponse &&
            (url.origin === scope.location.origin || url.pathname.endsWith('.wasm'))
          ) {
            try {
              await cache.put(request, networkResponse.clone());
            } catch {
              // Quota exceeded on secondary cache write: still serve live response safely
            }
          }
          return enforceCrossOriginIsolationHeaders(networkResponse);
        } catch {
          const cachedResponse =
            (await cache.match(request)) ??
            (request.mode === 'navigate' || url.pathname === '/' || !url.pathname.includes('.')
              ? await cache.match('/index.html')
              : undefined);

          if (!cachedResponse) {
            return enforceCrossOriginIsolationHeaders(
              new Response('Offline Mode: Resource not found in local shell cache.', {
                status: 503,
                statusText: 'Service Unavailable',
              }),
            );
          }
          return enforceCrossOriginIsolationHeaders(cachedResponse);
        }
      })(),
    );
  });

  if (typeof scope.addEventListener === 'function') {
    (scope.addEventListener as (t: 'message', l: (e: SwMessageEventLike) => void) => void)(
      'message',
      (event: SwMessageEventLike) => {
        if (event.data?.type !== 'SKIP_WAITING_IF_SAFE') return;
        const activeTasks = event.data.activeCriticalTasks ?? [];
        if (activeTasks.length > 0) return;

        const activationPromise = (async () => {
          const safe = await isSafeToActivateNewVersion();
          if (safe) {
            await scope.skipWaiting();
          }
        })();
        event.waitUntil?.(activationPromise);
      },
    );
  }
}

// Auto-bind only when executed inside a genuine Service Worker Global Scope
const runtimeSelf = typeof self !== 'undefined' ? (self as unknown as Partial<SwGlobalScopeLike>) : undefined;
if (
  runtimeSelf &&
  typeof runtimeSelf.skipWaiting === 'function' &&
  typeof runtimeSelf.addEventListener === 'function' &&
  runtimeSelf.caches &&
  runtimeSelf.clients
) {
  registerOfflineFirstServiceWorkerListeners(runtimeSelf as SwGlobalScopeLike);
}
