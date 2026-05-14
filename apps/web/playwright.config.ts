import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright E2E config.
 *
 * Expectations before running `npm run test:e2e`:
 *  1. `npx playwright install chromium` once (downloads the browser)
 *  2. Postgres + (optional) Redis reachable; migrations applied; seed loaded
 *  3. Both servers running:
 *       npm run dev          (API on :3000)
 *       npm run dev:web      (SPA on :5173)
 *
 * The config does NOT auto-start servers; that decoupling avoids fragile
 * orchestration on Windows and lets the developer share the running stack
 * across multiple test runs.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  retries: process.env.CI ? 2 : 0,
  reporter: 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
