interface FetchBinding {
  fetch(request: Request): Promise<Response>;
}
export interface Env {
  readonly ASSETS: FetchBinding;
  readonly BACKEND: FetchBinding;
}

const AUDIOCODE_CSP_ENFORCE =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'";

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
  // AC-10-009 — enforce CSP on Cloudflare frontend Worker HTML/API responses.
  headers.set('Content-Security-Policy', AUDIOCODE_CSP_ENFORCE);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
function json(payload: unknown, status = 200): Response {
  return withSecurityHeaders(Response.json(payload, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  }));
}

async function serveCompressedWasm(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ error: 'WASM_ASSET_METHOD_NOT_ALLOWED' }, 405);
  }
  const url = new URL(request.url);
  const compressedUrl = new URL(url.pathname + '.gz' + url.search, url.origin);
  try {
    const compressed = await env.ASSETS.fetch(new Request(compressedUrl, {
      method: request.method,
      headers: request.headers,
    }));
    const contentType = compressed.headers.get('Content-Type') ?? '';
    if (!compressed.ok || contentType.toLowerCase().includes('text/html')) {
      return json({ error: 'WASM_RUNTIME_ASSET_UNAVAILABLE' }, 502);
    }
    const headers = new Headers(compressed.headers);
    headers.set('Content-Type', 'application/wasm');
    headers.set('Content-Encoding', 'gzip');
    headers.set('Cross-Origin-Resource-Policy', 'same-origin');
    return withSecurityHeaders(new Response(request.method === 'HEAD' ? null : compressed.body, {
      status: compressed.status,
      statusText: compressed.statusText,
      headers,
    }));
  } catch {
    return json({ error: 'WASM_RUNTIME_ASSET_UNAVAILABLE' }, 502);
  }
}

function isPlatformApiPath(pathname: string): boolean {
  return pathname === '/platform-api' || pathname.startsWith('/platform-api/');
}

function isBackendApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/') || isPlatformApiPath(pathname);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/healthz') {
      return json({ service: 'audiocode-frontend', status: 'ok' });
    }
    const isOrtWasmPath = url.pathname.startsWith('/ort/') ||
      (url.pathname.startsWith('/assets/') && /\/ort-wasm[^/]*\.wasm$/i.test(url.pathname));
    if (isOrtWasmPath && url.pathname.endsWith('.wasm')) {
      return serveCompressedWasm(request, env);
    }
    if (isBackendApiPath(url.pathname)) {
      try {
        // Preserve both public API prefixes. Direct /api/* calls are used by
        // the browser for platform compatibility endpoints; unknown local-only
        // runtime APIs must reach the backend's JSON 404, never SPA HTML.
        return withSecurityHeaders(await env.BACKEND.fetch(request));
      } catch {
        return json({ error: isPlatformApiPath(url.pathname) ? 'PLATFORM_BACKEND_UNAVAILABLE' : 'BACKEND_API_UNAVAILABLE' }, 502);
      }
    }
    try {
      return withSecurityHeaders(await env.ASSETS.fetch(request));
    } catch {
      return json({ error: 'FRONTEND_ASSETS_UNAVAILABLE' }, 503);
    }
  },
};
