import { expect, test } from '@playwright/test';

/**
 * Regression for Staging white-screen:
 * TypeError: (0 , fv.promisify) is not a function during main-bundle evaluation
 * left #root empty. This smoke asserts React mounts and the original error is gone.
 *
 * Against Staging: PLAYWRIGHT_BASE_URL=https://audiocode-frontend-staging.bijanbijane-1.workers.dev
 * Against local Cloudflare assets: serve dist-cloudflare and set PLAYWRIGHT_BASE_URL.
 */
test.describe('white-screen regression (promisify/execFile)', () => {
  test('SPA mounts into #root without Node promisify crash', async ({ page, baseURL }) => {
    expect(baseURL).toBeTruthy();

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => {
        const root = document.getElementById('root');
        return Boolean(root && root.childElementCount > 0);
      },
      { timeout: 20_000 },
    );

    const childCount = await page.locator('#root').evaluate((el) => el.childElementCount);
    expect(childCount).toBeGreaterThan(0);

    const nodeRuntimeCrash = pageErrors.filter((msg) =>
      /promisify\s*\)?\s*is not a function|promisify is not a function|tmpdir is not a function|homedir is not a function|node:child_process|externalized for browser compatibility/i.test(
        msg,
      ),
    );
    expect(nodeRuntimeCrash, `pageerrors=${JSON.stringify(pageErrors)}`).toEqual([]);

    // Persist denial must not hard-fail the Studio shell (DEGRADED/READY both mount App).
    await expect(page.getByTestId('studio-bootstrap-failed')).toHaveCount(0);
    await expect(page.getByTestId('studio-bootstrap-ready')).toBeVisible({ timeout: 20_000 });

    // Hub or studio chrome must be reachable (not an empty React root).
    const hubOrStudio = page
      .getByTestId('projects-hub-view')
      .or(page.getByTestId('project-title'))
      .or(page.getByTestId('audition-transport-deck'));
    await expect(hubOrStudio.first()).toBeVisible({ timeout: 20_000 });

    // Known app route must also render (not blank SPA shell).
    await page.goto('/studio', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => {
        const root = document.getElementById('root');
        return Boolean(root && root.childElementCount > 0);
      },
      { timeout: 20_000 },
    );
    await expect(page.getByTestId('studio-bootstrap-ready')).toBeVisible({ timeout: 20_000 });
    await expect(
      page
        .getByTestId('projects-hub-view')
        .or(page.getByTestId('project-title'))
        .or(page.getByTestId('audition-transport-deck'))
        .first(),
    ).toBeVisible({ timeout: 20_000 });
  });
});
