import { describe, expect, it, vi } from 'vitest';
import { gzipSync } from 'node:zlib';
import worker, {
  isKnownAppHtmlPath,
  resetOrtManifestCacheForTests,
  type Env,
} from './index';
import { WASM_MAGIC, isGzipMagic, isRawWasmMagic } from './wasmAssetDelivery';

function makeMinimalWasm(): Uint8Array {
  const bytes = new Uint8Array(48);
  bytes.set(WASM_MAGIC, 0);
  bytes[4] = 1;
  return bytes;
}

function makeEnv(overrides?: {
  readonly wasmGz?: Uint8Array;
  readonly htmlOnWasmGz?: boolean;
}) {
  let assetsFetch: ReturnType<typeof vi.fn>;
  let backendFetch: ReturnType<typeof vi.fn>;
  const raw = makeMinimalWasm();
  const wasmGz = overrides?.wasmGz ?? new Uint8Array(gzipSync(Buffer.from(raw)));
  assetsFetch = vi.fn(async (request: Request) => {
    const url = new URL(request.url);
    if (url.pathname === '/index.html' || url.pathname === '/') {
      return new Response('<!doctype html><html lang="fa"><head><title>آواپرداز</title><meta name="robots" content="noindex, nofollow"/></head><body><div id="root"></div></body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    if (url.pathname.endsWith('.wasm.gz')) {
      if (overrides?.htmlOnWasmGz) {
        return new Response('<html>spa</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }
      // Simulate Static Assets returning stored gzip bytes (no Content-Encoding).
      return new Response(new Blob([Uint8Array.from(wasmGz)]), {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
    }
    if (url.pathname === '/release-manifest.json') {
      return Response.json({
        buildId: 'test-build',
        ortPackageVersion: '1.31.1',
        ortRuntimeAssets: [],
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
    raw,
    wasmGz,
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

  it('WASM-F001: /ort/*.wasm returns raw \\0asm without Content-Encoding gzip', async () => {
    resetOrtManifestCacheForTests();
    const { env, assetsFetch } = makeEnv();
    const response = await worker.fetch(
      new Request('https://staging.example/ort/ort-wasm-simd-threaded.jsep.wasm', {
        headers: { 'Accept-Encoding': 'gzip, deflate, br' },
      }),
      env,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/wasm');
    expect(response.headers.get('Content-Encoding')).toBeNull();
    expect(response.headers.get('X-Avapardaz-Wasm-Representation')).toBe('raw');
    const body = new Uint8Array(await response.arrayBuffer());
    expect(isRawWasmMagic(body)).toBe(true);
    expect(isGzipMagic(body)).toBe(false);
    const gzCall = assetsFetch.mock.calls.find((c) =>
      String(c[0].url).endsWith('.wasm.gz'),
    );
    expect(gzCall).toBeTruthy();
    expect(gzCall![0].headers.get('Accept-Encoding')).toBe('identity');
  });

  it('WASM-F001: HEAD /ort/*.wasm agrees with GET (no body, raw headers)', async () => {
    resetOrtManifestCacheForTests();
    const { env } = makeEnv();
    const response = await worker.fetch(
      new Request('https://staging.example/ort/ort-wasm-simd.wasm', { method: 'HEAD' }),
      env,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/wasm');
    expect(response.headers.get('Content-Encoding')).toBeNull();
    expect(Number(response.headers.get('Content-Length'))).toBeGreaterThan(0);
    expect((await response.arrayBuffer()).byteLength).toBe(0);
  });

  it('WASM-F002: HTML SPA fallback on .wasm.gz is rejected', async () => {
    resetOrtManifestCacheForTests();
    const { env } = makeEnv({ htmlOnWasmGz: true });
    const response = await worker.fetch(
      new Request('https://staging.example/ort/ort-wasm-simd.wasm'),
      env,
    );
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'WASM_UNEXPECTED_CONTENT_TYPE' });
  });

  it('WASM-RT-007: hashed /assets/ort-wasm*.wasm uses the same raw contract', async () => {
    resetOrtManifestCacheForTests();
    const { env } = makeEnv();
    const response = await worker.fetch(
      new Request('https://staging.example/assets/ort-wasm-simd-threaded-AbCdEf.wasm'),
      env,
    );
    expect(response.status).toBe(200);
    const body = new Uint8Array(await response.arrayBuffer());
    expect(isRawWasmMagic(body)).toBe(true);
    expect(response.headers.get('Content-Encoding')).toBeNull();
  });
});
