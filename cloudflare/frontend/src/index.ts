interface FetchBinding {
  fetch(request: Request): Promise<Response>;
}
export interface Env {
  readonly ASSETS: FetchBinding;
  readonly BACKEND: FetchBinding;
}

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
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
function isPlatformApiPath(pathname: string): boolean {
  return pathname === '/platform-api' || pathname.startsWith('/platform-api/');
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/healthz') {
      return json({ service: 'audiocode-frontend', status: 'ok' });
    }
    if (isPlatformApiPath(url.pathname)) {
      try {
        // Preserve the /platform-api prefix: the backend Worker accepts both
        // the public browser path and its internal /api/v1 path.
        return withSecurityHeaders(await env.BACKEND.fetch(request));
      } catch {
        return json({ error: 'PLATFORM_BACKEND_UNAVAILABLE' }, 502);
      }
    }
    try {
      return withSecurityHeaders(await env.ASSETS.fetch(request));
    } catch {
      return json({ error: 'FRONTEND_ASSETS_UNAVAILABLE' }, 503);
    }
  },
};
