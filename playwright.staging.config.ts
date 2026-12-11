import { defineConfig, devices } from '@playwright/test';

/**
 * Staging-only Playwright config (no local webServer).
 * Usage:
 *   PLAYWRIGHT_BASE_URL=https://audiocode-frontend-staging.bijanbijane-1.workers.dev \
 *     npx playwright test -c playwright.staging.config.ts e2e/shahab-wasm-runtime.pw.ts
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.pw\.ts/,
  timeout: 180_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL:
      process.env.PLAYWRIGHT_BASE_URL ||
      'https://audiocode-frontend-staging.bijanbijane-1.workers.dev',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    },
  },
  projects: [
    {
      name: 'chromium-desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
});
