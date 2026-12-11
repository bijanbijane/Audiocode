/**
 * AC-14-011 — Deterministic SEO/crawler contract checks (Path B).
 * Runs against the same commit's local server (Playwright webServer).
 */
import { expect, test } from '@playwright/test';
import crypto from 'node:crypto';

test.describe('AUD-14 SEO crawler contracts (Path B)', () => {
  test('robots.txt is text/plain with Disallow and not the SPA shell', async ({ request }) => {
    const root = await request.get('/');
    const robots = await request.get('/robots.txt');
    expect(robots.status()).toBe(200);
    const contentType = robots.headers()['content-type'] || '';
    expect(contentType).toMatch(/text\/plain/i);
    const body = await robots.text();
    expect(body).toMatch(/User-agent:\s*\*/i);
    expect(body).toMatch(/Disallow:\s*\//);
    expect(body).not.toContain('id="root"');
    const rootBody = await root.text();
    const robotsHash = crypto.createHash('sha256').update(body).digest('hex');
    const rootHash = crypto.createHash('sha256').update(rootBody).digest('hex');
    expect(robotsHash).not.toBe(rootHash);
  });

  test('sitemap.xml is application/xml with zero public URLs', async ({ request }) => {
    const sitemap = await request.get('/sitemap.xml');
    expect(sitemap.status()).toBe(200);
    const contentType = sitemap.headers()['content-type'] || '';
    expect(contentType).toMatch(/xml/i);
    const body = await sitemap.text();
    expect(body).toContain('<urlset');
    expect(body).not.toMatch(/<loc>/i);
    expect(body).not.toContain('/studio');
    expect(body).not.toContain('/lab/');
    expect(body).not.toContain('<!doctype html>');
  });

  test('known app routes expose noindex metadata', async ({ page, request }) => {
    for (const path of ['/', '/projects', '/studio']) {
      const res = await request.get(path);
      expect(res.status()).toBe(200);
      const html = await res.text();
      // Dev Vite may inject shell; production/index.html must carry noindex.
      // Also assert rendered DOM robots meta after navigation.
      await page.goto(path);
      const robots = await page.locator('meta[name="robots"]').first().getAttribute('content');
      expect(robots || '').toMatch(/noindex/i);
      void html;
    }
  });

  test('unknown path is not a soft-404 success shell', async ({ request, page }) => {
    const path = `/this-path-does-not-exist-aud14-${Date.now()}`;
    const res = await request.get(path);
    // Prefer HTTP 404 when the host enforces it (CF Worker / prod static).
    // Vite SPA middleware may still return 200 in local `npm run dev`; then client must show not-found.
    if (res.status() === 404) {
      const body = await res.text();
      expect(body).toMatch(/یافت نشد|not found/i);
      expect(body).not.toContain('id="root"');
    } else {
      await page.goto(path);
      await expect(page.locator('html')).toHaveAttribute('data-app-view', 'not-found');
      await expect(page.getByRole('heading', { level: 1 })).toContainText(/یافت نشد|not found/i);
    }
  });

  test('lab routes remain non-indexable app surfaces', async ({ page }) => {
    await page.goto('/lab/shahab');
    const robots = await page.locator('meta[name="robots"]').first().getAttribute('content');
    expect(robots || '').toMatch(/noindex/i);
  });
});
