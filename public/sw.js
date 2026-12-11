// Avapardaz Offline-First Service Worker (classic script — no ES module export syntax)
var APP_SHELL_CACHE_VERSION = "paudio-shell-v1.3.2";
// WASM-F006: default ORT cache identity; release-manifest buildId overrides at runtime when available.
var ORT_OFFLINE_CACHE_VERSION = "avapardaz-ort-v1.31.1";
var ORT_WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d];
var ORT_GZIP_MAGIC = [0x1f, 0x8b];
var APP_SHELL_CRITICAL_ASSETS = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/icon.svg",
  "/asr-stream-worklet.js",
  "/fonts/vazirmatn-arabic-400-normal.woff2",
  "/fonts/vazirmatn-arabic-500-normal.woff2",
  "/fonts/vazirmatn-arabic-600-normal.woff2",
  "/fonts/vazirmatn-arabic-700-normal.woff2",
  "/fonts/vazirmatn-latin-400-normal.woff2",
  "/fonts/vazirmatn-latin-500-normal.woff2",
  "/fonts/vazirmatn-latin-600-normal.woff2",
  "/fonts/vazirmatn-latin-700-normal.woff2",
  "/fonts/jetbrains-mono-latin-400-normal.woff2",
  "/fonts/jetbrains-mono-latin-500-normal.woff2",
  "/fonts/jetbrains-mono-latin-600-normal.woff2",
  "/fonts/jetbrains-mono-latin-700-normal.woff2"
];

function isOrtOfflineAssetPath(pathname) {
  return pathname === "/ort" || pathname.indexOf("/ort/") === 0;
}

function bytesStartWith(bytes, magic) {
  if (!bytes || bytes.length < magic.length) return false;
  for (var i = 0; i < magic.length; i++) {
    if (bytes[i] !== magic[i]) return false;
  }
  return true;
}

/** WASM-F003: only cache verified raw WASM (or non-WASM ORT assets that are OK). */
async function isSafeOrtResponseToCache(pathname, response) {
  if (!response || !response.ok || response.status === 206) return false;
  if (!/\.wasm$/i.test(pathname)) return true;
  try {
    var clone = response.clone();
    var buf = new Uint8Array(await clone.arrayBuffer());
    if (buf.byteLength === 0) return false;
    if (bytesStartWith(buf, ORT_GZIP_MAGIC)) return false;
    if (!bytesStartWith(buf, ORT_WASM_MAGIC)) return false;
    return true;
  } catch (_e) {
    return false;
  }
}

async function resolveOrtCacheName() {
  try {
    var res = await fetch("/release-manifest.json", { cache: "no-store" });
    if (!res.ok) return ORT_OFFLINE_CACHE_VERSION;
    var manifest = await res.json();
    if (manifest && typeof manifest.serviceWorkerCacheVersion === "string" && manifest.serviceWorkerCacheVersion) {
      return manifest.serviceWorkerCacheVersion;
    }
    if (manifest && typeof manifest.buildId === "string" && manifest.buildId) {
      var ortVer =
        typeof manifest.ortPackageVersion === "string" && manifest.ortPackageVersion
          ? manifest.ortPackageVersion
          : "1.31.1";
      return "avapardaz-" + manifest.buildId + "-ort-" + ortVer;
    }
  } catch (_e) {}
  return ORT_OFFLINE_CACHE_VERSION;
}

function shouldBypassShellInterception(url, origin, requestHeaders) {
  // AC-08-006: /ort/ is handled by dedicated offline package cache — do not bypass.
  if (isOrtOfflineAssetPath(url.pathname)) {
    return false;
  }
  if (
    url.pathname.startsWith("/models/") ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/v1/") ||
    url.pathname.startsWith("/platform-api/") ||
    url.pathname.startsWith("/@vite/") ||
    url.pathname.startsWith("/@fs/") ||
    url.pathname.startsWith("/@id/") ||
    url.pathname.startsWith("/src/") ||
    url.pathname.startsWith("/node_modules/")
  ) {
    return true;
  }
  if (requestHeaders && requestHeaders.has("range")) {
    return true;
  }
  if (/\.(wav|rf64|mp3|ogg|flac|m4a|opus|aac)$/i.test(url.pathname)) {
    return true;
  }
  if (origin && url.origin !== origin && !url.pathname.endsWith(".wasm")) {
    return true;
  }
  return false;
}

function enforceCrossOriginIsolationHeaders(response) {
  if (response.status === 0 || response.type === "opaque") {
    return response;
  }
  var headers = new Headers(response.headers);
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  headers.set("Cross-Origin-Embedder-Policy", "credentialless");
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: headers
  });
}

async function isSafeToActivateNewVersion(locksApi) {
  var api =
    locksApi ||
    (typeof navigator !== "undefined" && "locks" in navigator ? navigator.locks : undefined);
  if (!api || !api.query) return true;
  var state = await api.query();
  var heldLocks = state.held || [];
  var hasActiveProjectOrAiJob = heldLocks.some(function (lock) {
    return (
      Boolean(lock.name && lock.name.startsWith("project_edit_lock_")) ||
      Boolean(lock.name && lock.name.startsWith("avapardaz-")) ||
      Boolean(lock.name && lock.name.startsWith("ai-job-")) ||
      Boolean(lock.name && lock.name.startsWith("render-job-")) ||
      Boolean(lock.name && lock.name.startsWith("model-install-"))
    );
  });
  return !hasActiveProjectOrAiJob;
}

function registerOfflineFirstServiceWorkerListeners(scope) {
  scope.addEventListener("install", function (event) {
    event.waitUntil(
      (async function () {
        var cache = await scope.caches.open(APP_SHELL_CACHE_VERSION);
        await cache.addAll(APP_SHELL_CRITICAL_ASSETS);
        var canActivateImmediately = await isSafeToActivateNewVersion();
        if (canActivateImmediately) {
          await scope.skipWaiting();
        }
      })()
    );
  });

  scope.addEventListener("activate", function (event) {
    event.waitUntil(
      (async function () {
        var keys = await scope.caches.keys();
        for (var i = 0; i < keys.length; i++) {
          var key = keys[i];
          if (key.startsWith("paudio-shell-") && key !== APP_SHELL_CACHE_VERSION) {
            await scope.caches.delete(key);
          }
        }
        await scope.clients.claim();
      })()
    );
  });

  scope.addEventListener("fetch", function (event) {
    var request = event.request;
    if (request.method !== "GET") return;
    var url = new URL(request.url);
    if (isOrtOfflineAssetPath(url.pathname)) {
      event.respondWith(
        (async function () {
          var cacheName = await resolveOrtCacheName();
          var ortCache = await scope.caches.open(cacheName);
          var cachedOrt = await ortCache.match(request);
          if (cachedOrt) {
            // Re-validate cached WASM before reuse (WASM-F003).
            if (/\.wasm$/i.test(url.pathname)) {
              var cachedOk = await isSafeOrtResponseToCache(url.pathname, cachedOrt.clone());
              if (!cachedOk) {
                try {
                  await ortCache.delete(request);
                } catch (_del) {}
                cachedOrt = null;
              }
            }
            if (cachedOrt) {
              return enforceCrossOriginIsolationHeaders(cachedOrt);
            }
          }
          try {
            var ortNetwork = await fetch(request);
            if (await isSafeOrtResponseToCache(url.pathname, ortNetwork)) {
              try {
                await ortCache.put(request, ortNetwork.clone());
              } catch (_q) {}
            }
            // Migrate away from legacy package-version-only ORT caches without broad purge.
            try {
              var keys = await scope.caches.keys();
              for (var ki = 0; ki < keys.length; ki++) {
                var key = keys[ki];
                if (
                  key.indexOf("avapardaz-ort-") === 0 &&
                  key !== cacheName &&
                  key.indexOf("avapardaz-") === 0
                ) {
                  // Only delete legacy semver-only ORT namespaces, not shell caches.
                  if (/^avapardaz-ort-v?\d/.test(key)) {
                    await scope.caches.delete(key);
                  }
                }
              }
            } catch (_mig) {}
            return enforceCrossOriginIsolationHeaders(ortNetwork);
          } catch (_offlineOrt) {
            return enforceCrossOriginIsolationHeaders(
              new Response("ORT_ASSET_MISSING: offline ORT package incomplete.", {
                status: 503,
                statusText: "Service Unavailable",
                headers: { "X-Avapardaz-Error": "ORT_ASSET_MISSING" }
              })
            );
          }
        })()
      );
      return;
    }
    if (shouldBypassShellInterception(url, scope.location.origin, request.headers)) {
      return;
    }
    event.respondWith(
      (async function () {
        var cache = await scope.caches.open(APP_SHELL_CACHE_VERSION);
        try {
          var networkResponse = await fetch(request);
          var cacheControl = (networkResponse.headers.get("Cache-Control") || "").toLowerCase();
          var isCacheableResponse =
            networkResponse.ok &&
            networkResponse.status !== 206 &&
            networkResponse.type !== "opaque" &&
            cacheControl.indexOf("no-store") === -1;
          if (
            isCacheableResponse &&
            (url.origin === scope.location.origin || url.pathname.endsWith(".wasm"))
          ) {
            try {
              await cache.put(request, networkResponse.clone());
            } catch (_quotaErr) {
              // Quota exceeded on secondary write; still return live response cleanly
            }
          }
          return enforceCrossOriginIsolationHeaders(networkResponse);
        } catch (_offlineErr) {
          var cachedResponse = await cache.match(request);
          if (
            !cachedResponse &&
            (request.mode === "navigate" || url.pathname === "/" || url.pathname.indexOf(".") === -1)
          ) {
            cachedResponse = await cache.match("/index.html");
          }
          if (!cachedResponse) {
            return enforceCrossOriginIsolationHeaders(
              new Response("Offline Mode: Resource not found in local shell cache.", {
                status: 503,
                statusText: "Service Unavailable"
              })
            );
          }
          return enforceCrossOriginIsolationHeaders(cachedResponse);
        }
      })()
    );
  });

  scope.addEventListener("message", function (event) {
    var data = event.data;
    if (!data || data.type !== "SKIP_WAITING_IF_SAFE") return;
    if (Array.isArray(data.activeCriticalTasks) && data.activeCriticalTasks.length > 0) return;
    var promise = (async function () {
      var safe = await isSafeToActivateNewVersion();
      if (safe) {
        await scope.skipWaiting();
      }
    })();
    if (typeof event.waitUntil === "function") {
      event.waitUntil(promise);
    }
  });
}

if (
  typeof self !== "undefined" &&
  typeof self.skipWaiting === "function" &&
  typeof self.addEventListener === "function" &&
  self.caches &&
  self.clients
) {
  registerOfflineFirstServiceWorkerListeners(self);
}
