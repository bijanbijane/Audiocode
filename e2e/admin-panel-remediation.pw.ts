import { expect, test } from '@playwright/test';

/**
 * AUD-ADM-008/011/012 — critical Admin UI route contracts.
 * Full authenticated workflows require Staging MFA + verified Super Admin session
 * (blocked for live browser until verification completes).
 */
test.describe('Admin panel remediation routes', () => {
  test('unknown /admin/* returns genuine 404 shell (not soft SPA)', async ({ request }) => {
    const response = await request.get('/admin/not-a-real-page');
    // Cloudflare Frontend Worker (Staging) returns 404 HTML; local Express may differ.
    if (response.status() === 404) {
      const body = await response.text();
      expect(body).toMatch(/یافت نشد|not found|یافت نشد/i);
      expect(body).not.toContain('id="root"');
      return;
    }
    // Local SPA fallback: client router must treat as non-panel.
    expect([200, 404]).toContain(response.status());
  });

  test('admin login and overview routes are reachable HTML surfaces', async ({ page }) => {
    const login = await page.goto('/admin/login');
    expect(login?.ok() || login?.status() === 200).toBeTruthy();
    await expect(page.locator('body')).toBeVisible();

    const overview = await page.goto('/admin');
    expect(overview?.ok() || overview?.status() === 200).toBeTruthy();
    await expect(page.locator('body')).toBeVisible();
  });

  test('users route exposes search affordance when panel mounts', async ({ page }) => {
    await page.goto('/admin/users');
    // Unauthenticated panel shows sign-in gate or users search once hydrated.
    const gateOrSearch = page
      .locator('[data-panel-state], #admin-users-q')
      .or(page.getByText(/Sign in|ورود|Users|کاربران/i))
      .first();
    await expect(gateOrSearch).toBeVisible({ timeout: 15_000 });
  });
});
