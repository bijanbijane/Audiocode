import { describe, expect, it, vi } from 'vitest';
import worker, { type Env } from './index';

function makeEnv() {
  let assetsFetch: ReturnType<typeof vi.fn>;
  let backendFetch: ReturnType<typeof vi.fn>;
  assetsFetch = vi.fn(async (_request: Request) =>
    new Response('<!doctype html><title>SPA</title>', {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    }),
  );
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

  it('serves the SPA shell with security headers without invoking the backend', async () => {
    const { env, backendFetch, assetsFetch } = makeEnv();
    const response = await worker.fetch(new Request('https://staging.example/'), env);

    expect(response.status).toBe(200);
    expect(await response.text()).toContain('<title>SPA</title>');
    expect(assetsFetch).toHaveBeenCalledOnce();
    expect(backendFetch).not.toHaveBeenCalled();
    expect(response.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
    expect(response.headers.get('Cross-Origin-Embedder-Policy')).toBe('credentialless');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });
});
