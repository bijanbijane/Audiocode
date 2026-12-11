import {
  assertNoSensitiveLogPayload,
  buildFrontendLogLine,
  createRequestCorrelationId,
  shouldLogFrontendEvent,
} from './observability';
import {
  lookupOrtIntegrity,
  materializeRawWasmFromGzip,
  type ReleaseManifestOrtSection,
  type WasmDeliveryErrorCode,
} from './wasmAssetDelivery';

interface FetchBinding {
  fetch(request: Request): Promise<Response>;
}
export interface Env {
  readonly ASSETS: FetchBinding;
  readonly BACKEND: FetchBinding;
}

let cachedOrtManifest: ReleaseManifestOrtSection | null | undefined;

async function loadOrtReleaseManifest(
  env: Env,
  requestUrl: string,
): Promise<ReleaseManifestOrtSection | null> {
  if (cachedOrtManifest !== undefined) return cachedOrtManifest;
  const origins = [requestUrl, 'https://assets.local/'];
  for (const base of origins) {
    try {
      const manifestUrl = new URL('/release-manifest.json', base);
      const res = await env.ASSETS.fetch(
        new Request(manifestUrl, {
          method: 'GET',
          headers: { Accept: 'application/json', 'Accept-Encoding': 'identity' },
        }),
      );
      if (!res.ok) continue;
      const json = (await res.json()) as ReleaseManifestOrtSection;
      if (json && typeof json === 'object') {
        if (!json.ortRuntimeAssets || json.ortRuntimeAssets.length === 0) {
          // Fallback sidecar written by the Cloudflare ORT packaging plugin.
          try {
            const sideUrl = new URL('/ort/ort-wasm-integrity.json', base);
            const side = await env.ASSETS.fetch(
              new Request(sideUrl, {
                method: 'GET',
                headers: { Accept: 'application/json', 'Accept-Encoding': 'identity' },
              }),
            );
            if (side.ok) {
              const sideJson = (await side.json()) as {
                packageVersion?: string;
                assets?: ReleaseManifestOrtSection['ortRuntimeAssets'];
              };
              if (sideJson?.assets?.length) {
                cachedOrtManifest = {
                  ...json,
                  ortPackageVersion: sideJson.packageVersion ?? json.ortPackageVersion,
                  ortRuntimeAssets: sideJson.assets,
                };
                return cachedOrtManifest;
              }
            }
          } catch {
            /* optional */
          }
        }
        cachedOrtManifest = json;
        return cachedOrtManifest;
      }
    } catch {
      /* try next base */
    }
  }
  cachedOrtManifest = null;
  return null;
}

/** Test hook — clear cached release-manifest integrity section. */
export function resetOrtManifestCacheForTests(): void {
  cachedOrtManifest = undefined;
}

function wasmError(code: WasmDeliveryErrorCode, status: number): Response {
  return json({ error: code }, status);
}

const ROBOTS_TXT = `User-agent: *
Disallow: /

# ADR-014 Path B — app-only Web surface; no organic acquisition site.
# Brand: آواپرداز (Avapardaz). Public commercial release: BLOCKED.
`;

const SITEMAP_XML = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <!-- ADR-014 Path B: intentional empty sitemap — zero public URLs. -->
</urlset>
`;

function withSecurityHeaders(response: Response, extra?: HeadersInit): Response {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
  // Model catalog/artifacts are same-origin only (/api/v1/model-*). No open CDN connect-src.
  if (!headers.has('Content-Security-Policy')) {
    headers.set(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' 'wasm-unsafe-eval'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        "connect-src 'self'",
        "worker-src 'self' blob:",
        "media-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "frame-ancestors 'none'",
      ].join('; '),
    );
  }
  // AUD-ADM-018: staged HSTS on HTTPS edge responses; no preload without domain policy.
  if (!headers.has('Strict-Transport-Security')) {
    headers.set('Strict-Transport-Security', 'max-age=86400; includeSubDomains');
  }
  if (extra) {
    const more = new Headers(extra);
    more.forEach((value, key) => headers.set(key, value));
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function json(payload: unknown, status = 200): Response {
  return withSecurityHeaders(
    Response.json(payload, {
      status,
      headers: { 'Cache-Control': 'no-store' },
    }),
  );
}

function normalizePath(pathname: string): string {
  const trimmed = pathname.trim() || '/';
  if (trimmed === '/') return '/';
  return trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
}

function isPlatformApiPath(pathname: string): boolean {
  return pathname === '/platform-api' || pathname.startsWith('/platform-api/');
}

function isBackendApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/') || isPlatformApiPath(pathname);
}

function isStaticAssetPath(pathname: string): boolean {
  return (
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/ort/') ||
    /\.(?:js|mjs|css|map|wasm|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|json|webmanifest|gz)$/i.test(pathname)
  );
}

const KNOWN_LAB = new Set([
  '/lab/shahab',
  '/lab/hamta-benchmark',
  '/lab/graph',
  '/lab/storage',
  '/lab/research',
  '/lab/security',
  '/lab/portal',
]);

const ACCOUNT_SEGMENTS = new Set([
  '',
  'overview',
  'profile',
  'usage',
  'subscription',
  'devices',
  'security',
  'notifications',
  'integrations',
  'support',
  'storage',
  'workspace',
  'shahab-local',
]);

const ADMIN_SEGMENTS = new Set([
  '',
  'login',
  'overview',
  'users',
  'billing',
  'analytics',
  'shahab',
  'infrastructure',
  'security',
  'access',
  'audit',
  'support',
  'incidents',
]);

/** Mirror parsePanelRoute allowlist — unknown /admin/* and /account/* are real 404s (AUD-ADM-012). */
export function isKnownAppHtmlPath(pathname: string): boolean {
  const path = normalizePath(pathname);
  if (path === '/' || path === '/projects' || path === '/studio' || path === '/index.html') return true;
  if (path.startsWith('/studio/')) return true;
  if (path === '/account' || path.startsWith('/account/')) {
    const rest = path === '/account' ? '' : path.slice('/account/'.length);
    const [segment = '', maybeId] = rest.split('/');
    if (segment === 'support' && maybeId) return true;
    return ACCOUNT_SEGMENTS.has(segment) && !maybeId;
  }
  if (path === '/admin' || path.startsWith('/admin/')) {
    const rest = path === '/admin' ? '' : path.slice('/admin/'.length);
    const [segment = '', maybeId] = rest.split('/');
    if (segment === 'users' && maybeId) return true;
    if (segment === 'incidents' && maybeId) return true;
    return ADMIN_SEGMENTS.has(segment) && !maybeId;
  }
  if (KNOWN_LAB.has(path)) return true;
  return false;
}

function notFoundHtml(pathname: string): Response {
  const safe = pathname.replace(/[<>&"]/g, '');
  const body = `<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="robots" content="noindex, nofollow" />
  <title>یافت نشد — آواپرداز</title>
</head>
<body>
  <main>
    <h1>صفحه یافت نشد</h1>
    <p>مسیر <code>${safe}</code> در این فضای کاری تعریف نشده است.</p>
  </main>
</body>
</html>`;
  return withSecurityHeaders(
    new Response(body, {
      status: 404,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Robots-Tag': 'noindex, nofollow',
        'Cache-Control': 'no-store',
      },
    }),
  );
}

/**
 * WASM-F001/F002: fetch stored *.wasm.gz with Accept-Encoding: identity,
 * gunzip once in-worker, validate magic (+ trusted digest when available),
 * return raw application/wasm without Content-Encoding.
 */
export async function serveCompressedWasm(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return wasmError('WASM_ASSET_METHOD_NOT_ALLOWED', 405);
  }
  const url = new URL(request.url);
  const logicalPath = url.pathname;
  const compressedUrl = new URL(url.pathname + '.gz' + url.search, url.origin);

  let compressedResponse: Response;
  try {
    const assetHeaders = new Headers();
    assetHeaders.set('Accept-Encoding', 'identity');
    assetHeaders.set('Accept', 'application/octet-stream,*/*');
    compressedResponse = await env.ASSETS.fetch(
      new Request(compressedUrl, {
        method: 'GET',
        headers: assetHeaders,
      }),
    );
  } catch {
    return wasmError('WASM_FETCH_FAILED', 502);
  }

  const contentType = (compressedResponse.headers.get('Content-Type') ?? '').toLowerCase();
  if (!compressedResponse.ok) {
    return wasmError('WASM_HTTP_ERROR', 502);
  }
  if (contentType.includes('text/html') || contentType.includes('application/json')) {
    return wasmError('WASM_UNEXPECTED_CONTENT_TYPE', 502);
  }

  let compressedBytes: Uint8Array;
  try {
    compressedBytes = new Uint8Array(await compressedResponse.arrayBuffer());
  } catch {
    return wasmError('WASM_FETCH_FAILED', 502);
  }

  const manifest = await loadOrtReleaseManifest(env, request.url);
  const expected = lookupOrtIntegrity(manifest, logicalPath);

  let validated;
  try {
    validated = await materializeRawWasmFromGzip({
      logicalPath,
      compressedBytes,
      expected,
    });
  } catch (err) {
    const code =
      err && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'string'
        ? ((err as { code: WasmDeliveryErrorCode }).code)
        : 'WASM_DECOMPRESSION_FAILED';
    const status =
      code === 'WASM_RESOURCE_LIMIT_EXCEEDED'
        ? 413
        : code === 'WASM_INTEGRITY_FAILED' || code === 'WASM_INVALID_MAGIC_BYTES'
          ? 502
          : 502;
    return wasmError(code, status);
  }

  const headers = new Headers();
  headers.set('Content-Type', 'application/wasm');
  headers.delete('Content-Encoding');
  headers.set('Content-Length', String(validated.bytes.byteLength));
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  headers.set('X-Avapardaz-Wasm-Representation', 'raw');
  headers.set('X-Avapardaz-Wasm-Sha256', validated.rawSha256);
  if (validated.integrityVerified) {
    headers.set('X-Avapardaz-Wasm-Integrity', 'verified');
  }
  if (manifest?.buildId) {
    headers.set('X-Avapardaz-Build-Id', manifest.buildId);
  }

  const body =
    request.method === 'HEAD' ? null : new Blob([Uint8Array.from(validated.bytes)]);
  return withSecurityHeaders(
    new Response(body, {
      status: 200,
      headers,
    }),
  );
}

async function serveSpaShell(request: Request, env: Env): Promise<Response> {
  const indexUrl = new URL('/index.html', request.url);
  const assetResponse = await env.ASSETS.fetch(
    new Request(indexUrl, { method: request.method, headers: request.headers }),
  );
  return withSecurityHeaders(assetResponse, {
    'X-Robots-Tag': 'noindex, nofollow',
    'Cache-Control': 'no-store',
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const started = Date.now();
    const correlationId = createRequestCorrelationId(request);
    const response = await handleFrontendRequest(request, env);
    if (shouldLogFrontendEvent(response.status)) {
      const line = buildFrontendLogLine({
        correlationId,
        method: request.method,
        url: request.url,
        status: response.status,
        durationMs: Date.now() - started,
      });
      assertNoSensitiveLogPayload(line);
      console.log(line);
    }
    const headers = new Headers(response.headers);
    headers.set('X-Request-Id', correlationId);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
};

async function handleFrontendRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = normalizePath(url.pathname);

  // AC-14-001 — discovery documents before SPA fallback (never HTML shell).
  if (request.method === 'GET' || request.method === 'HEAD') {
    if (path === '/robots.txt') {
      return withSecurityHeaders(
        new Response(request.method === 'HEAD' ? null : ROBOTS_TXT, {
          status: 200,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'public, max-age=300',
          },
        }),
      );
    }
    if (path === '/sitemap.xml') {
      return withSecurityHeaders(
        new Response(request.method === 'HEAD' ? null : SITEMAP_XML, {
          status: 200,
          headers: {
            'Content-Type': 'application/xml; charset=utf-8',
            'Cache-Control': 'public, max-age=300',
          },
        }),
      );
    }
  }

  if (request.method === 'GET' && path === '/healthz') {
    return json({
      contractVersion: 'aud14-seo-v1',
      topology: 'cloudflare-frontend',
      probe: 'liveness',
      service: 'audiocode-frontend',
      status: 'ok',
      readinessStatus: 'HEALTHY',
      backendReadinessClaimed: false,
      seoPath: 'B',
      notes: 'Frontend liveness only; backend readiness requires cloudflare-backend /healthz.',
    });
  }

  const isOrtWasmPath =
    url.pathname.startsWith('/ort/') ||
    (url.pathname.startsWith('/assets/') && /\/ort-wasm[^/]*\.wasm$/i.test(url.pathname));
  if (isOrtWasmPath && url.pathname.endsWith('.wasm')) {
    return serveCompressedWasm(request, env);
  }

  if (isBackendApiPath(url.pathname)) {
    try {
      return withSecurityHeaders(await env.BACKEND.fetch(request));
    } catch {
      return json(
        {
          error: isPlatformApiPath(url.pathname)
            ? 'PLATFORM_BACKEND_UNAVAILABLE'
            : 'BACKEND_API_UNAVAILABLE',
        },
        502,
      );
    }
  }

  // Static assets pass through (release-manifest.json included).
  if (isStaticAssetPath(path) || path === '/release-manifest.json') {
    try {
      return withSecurityHeaders(await env.ASSETS.fetch(request));
    } catch {
      return json({ error: 'FRONTEND_ASSETS_UNAVAILABLE' }, 503);
    }
  }

  // AC-14-008 / AC-14-004 — known app routes: SPA + noindex; unknown: genuine 404.
  if (isKnownAppHtmlPath(path)) {
    try {
      return await serveSpaShell(request, env);
    } catch {
      return json({ error: 'FRONTEND_ASSETS_UNAVAILABLE' }, 503);
    }
  }

  return notFoundHtml(path);
}
