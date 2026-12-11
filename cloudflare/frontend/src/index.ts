import {
  buildFrontendLogLine,
  createRequestCorrelationId,
  shouldLogFrontendEvent,
} from './observability';

interface FetchBinding {
  fetch(request: Request): Promise<Response>;
}
export interface Env {
  readonly ASSETS: FetchBinding;
  readonly BACKEND: FetchBinding;
}

function withSecurityHeaders(response: Response, correlationId?: string): Response {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
  if (correlationId) headers.set('X-Request-Id', correlationId);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
function json(payload: unknown, status = 200, correlationId?: string): Response {
  return withSecurityHeaders(Response.json(payload, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  }), correlationId);
}

async function serveCompressedWasm(request: Request, env: Env, correlationId: string): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ error: 'WASM_ASSET_METHOD_NOT_ALLOWED' }, 405, correlationId);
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
      return json({ error: 'WASM_RUNTIME_ASSET_UNAVAILABLE' }, 502, correlationId);
    }
    const headers = new Headers(compressed.headers);
    headers.set('Content-Type', 'application/wasm');
    headers.set('Content-Encoding', 'gzip');
    headers.set('Cross-Origin-Resource-Policy', 'same-origin');
    return withSecurityHeaders(new Response(request.method === 'HEAD' ? null : compressed.body, {
      status: compressed.status,
      statusText: compressed.statusText,
      headers,
    }), correlationId);
  } catch {
    return json({ error: 'WASM_RUNTIME_ASSET_UNAVAILABLE' }, 502, correlationId);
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
    const started = Date.now();
    const correlationId = createRequestCorrelationId(request);
    const url = new URL(request.url);
    let response: Response;
    try {
      if (request.method === 'GET' && url.pathname === '/healthz') {
        response = json({ service: 'audiocode-frontend', status: 'ok', observability: 'enabled' }, 200, correlationId);
      } else {
        const isOrtWasmPath = url.pathname.startsWith('/ort/') ||
          (url.pathname.startsWith('/assets/') && /\/ort-wasm[^/]*\.wasm$/i.test(url.pathname));
        if (isOrtWasmPath && url.pathname.endsWith('.wasm')) {
          response = await serveCompressedWasm(request, env, correlationId);
        } else if (isBackendApiPath(url.pathname)) {
          try {
            response = withSecurityHeaders(await env.BACKEND.fetch(request), correlationId);
          } catch {
            response = json({
              error: isPlatformApiPath(url.pathname) ? 'PLATFORM_BACKEND_UNAVAILABLE' : 'BACKEND_API_UNAVAILABLE',
            }, 502, correlationId);
          }
        } else {
          try {
            response = withSecurityHeaders(await env.ASSETS.fetch(request), correlationId);
          } catch {
            response = json({ error: 'FRONTEND_ASSETS_UNAVAILABLE' }, 503, correlationId);
          }
        }
      }
    } catch {
      response = json({ error: 'FRONTEND_UNHANDLED_ERROR' }, 500, correlationId);
    }

    if (shouldLogFrontendEvent(response.status)) {
      // Workers runtime console — redacted path only; never Authorization/audio.
      console.log(buildFrontendLogLine({
        correlationId,
        method: request.method,
        url: request.url,
        status: response.status,
        durationMs: Date.now() - started,
      }));
    }
    return response;
  },
};
