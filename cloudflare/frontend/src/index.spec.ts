import { describe, expect, it, vi } from 'vitest';
import worker, { isKnownAppHtmlPath, type Env } from './index';

function makeEnv() {
  let assetsFetch: ReturnType<typeof vi.fn>;
  let backendFetch: ReturnType<typeof vi.fn>;
  assetsFetch = vi.fn(async (request: Request) => {
    const url = new URL(request.url);
    if (url.pathname === '/index.html' || url.pathname === '/') {
      return new Response('<!doctype html><html lang="fa"><head><title>آواپرداز</title><meta name="robots" content="noindex, nofollow"/></head><body><div id="root"></div></body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    return new Response('asset', {
      status: 200,
      headers: { 'Content-Type': 'application/javascript' },
    });
  });
  backendFetch = vi.fn(async (_request: Request) =>
    Response.json({ error: 'NOT_FOUND' }, { status: 404 }),
  );
  return {
    env: {
      ASSETS: { fetch: assetsFetch },
      BACKEND: { fetch: backendFetch },
    } as Env,
    assetsFetch,
    backendFetch,
  };
}

describe('Cloudflare frontend Worker routing', () => {
  it('forwards direct /api/v1 endpoints to the backend instead of SPA fallback', async () => {
    const { env, assetsFetch, backendFetch } = makeEnv();
    const response = await worker.fetch(
      new Request('https://staging.example/api/v1/crypto/public-key'),
      env,
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'NOT_FOUND' });
    expect(backendFetch).toHaveBeenCalledOnce();
    expect(new URL(backendFetch.mock.calls[0][0].url).pathname).toBe('/api/v1/crypto/public-key');
    expect(assetsFetch).not.toHaveBeenCalled();
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
  });

  it('returns a backend JSON 404 for local-only Shahab routes, not index.html', async () => {
    const { env, assetsFetch, backendFetch } = makeEnv();
    const response = await worker.fetch(
      new Request('https://staging.example/api/shahab/runtime-status'),
      env,
    );

    expect(response.status).toBe(404);
    expect(response.headers.get('Content-Type')).toContain('application/json');
    expect(await response.json()).toEqual({ error: 'NOT_FOUND' });
    expect(backendFetch).toHaveBeenCalledOnce();
    expect(assetsFetch).not.toHaveBeenCalled();
  });

  it('preserves the /platform-api prefix when forwarding to the backend', async () => {
    const { env, backendFetch, assetsFetch } = makeEnv();
    const response = await worker.fetch(
      new Request('https://staging.example/platform-api/api/v1/auth/me'),
      env,
    );

    expect(response.status).toBe(404);
    expect(new URL(backendFetch.mock.calls[0][0].url).pathname).toBe('/platform-api/api/v1/auth/me');
    expect(assetsFetch).not.toHaveBeenCalled();
  });

  it('serves known app SPA shell with X-Robots-Tag noindex', async () => {
    const { env, backendFetch, assetsFetch } = makeEnv();
    const response = await worker.fetch(new Request('https://staging.example/'), env);

    expect(response.status).toBe(200);
    expect(await response.text()).toContain('id="root"');
    expect(assetsFetch).toHaveBeenCalled();
    expect(backendFetch).not.toHaveBeenCalled();
    expect(response.headers.get('X-Robots-Tag')).toContain('noindex');
    expect(response.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
  });

  it('AC-14-001: robots.txt is text/plain and not the SPA HTML shell', async () => {
    const { env, assetsFetch } = makeEnv();
    const response = await worker.fetch(new Request('https://staging.example/robots.txt'), env);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/plain');
    const body = await response.text();
    expect(body).toContain('Disallow: /');
    expect(body).not.toContain('<div id="root"');
    expect(assetsFetch).not.toHaveBeenCalled();
  });

  it('AC-14-001: sitemap.xml is application/xml with zero public URLs', async () => {
    const { env, assetsFetch } = makeEnv();
    const response = await worker.fetch(new Request('https://staging.example/sitemap.xml'), env);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('application/xml');
    const body = await response.text();
    expect(body).toContain('<urlset');
    expect(body).not.toMatch(/<loc>/i);
    expect(body).not.toContain('/studio');
    expect(body).not.toContain('/lab/');
    expect(assetsFetch).not.toHaveBeenCalled();
  });

  it('AC-14-008: unknown paths return HTTP 404 not-found document', async () => {
    const { env, assetsFetch } = makeEnv();
    const response = await worker.fetch(
      new Request('https://staging.example/this-path-does-not-exist-aud14'),
      env,
    );
    expect(response.status).toBe(404);
    expect(response.headers.get('Content-Type')).toContain('text/html');
    expect(response.headers.get('X-Robots-Tag')).toContain('noindex');
    const body = await response.text();
    expect(body).toContain('صفحه یافت نشد');
    expect(body).not.toContain('id="root"');
    expect(assetsFetch).not.toHaveBeenCalled();
  });

  it('classifies known app HTML paths', () => {
    expect(isKnownAppHtmlPath('/studio/abc')).toBe(true);
    expect(isKnownAppHtmlPath('/lab/shahab')).toBe(true);
    expect(isKnownAppHtmlPath('/account')).toBe(true);
    expect(isKnownAppHtmlPath('/account/devices')).toBe(true);
    expect(isKnownAppHtmlPath('/admin')).toBe(true);
    expect(isKnownAppHtmlPath('/admin/users')).toBe(true);
    expect(isKnownAppHtmlPath('/admin/not-a-real-page')).toBe(false);
    expect(isKnownAppHtmlPath('/account/unknown-segment')).toBe(false);
    expect(isKnownAppHtmlPath('/marketing')).toBe(false);
  });

  it('serves /account and /admin SPA shells', async () => {
    const { env, assetsFetch, backendFetch } = makeEnv();
    for (const path of ['/account', '/admin/overview']) {
      const response = await worker.fetch(new Request(`https://staging.example${path}`), env);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('id="root"');
    }
    expect(assetsFetch).toHaveBeenCalled();
    expect(backendFetch).not.toHaveBeenCalled();
  });
});
