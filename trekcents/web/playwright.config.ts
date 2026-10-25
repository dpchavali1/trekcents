import { defineConfig, devices } from '@playwright/test';

// The Worker serves the built web app and the API from one origin, on a throwaway local D1/R2 store.
// Served over local HTTPS because the session cookie is `Secure` and WebKit does not exempt http://127.0.0.1.
// `pnpm run e2e` builds first (see package.json), because wrangler serves ../web/dist.
const PORT = 8787;
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: { baseURL: `https://127.0.0.1:${PORT}`, ignoreHTTPSErrors: true, trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: {
    command: `rm -rf ../web/.e2e-state && pnpm exec wrangler d1 migrations apply trekcents-e2e --config wrangler.e2e.toml --local --persist-to ../web/.e2e-state && pnpm exec wrangler dev --config wrangler.e2e.toml --local --port ${PORT} --ip 127.0.0.1 --local-protocol https --var WEB_AUTH_MODE:mock --var APP_ORIGIN:https://127.0.0.1:${PORT} --var JWT_SECRET:local-e2e-jwt-secret-at-least-32-characters --var SESSION_SECRET:local-e2e-session-secret-at-least-32-characters --var RECEIPT_SECRET:local-e2e-receipt-secret-at-least-32-characters --persist-to ../web/.e2e-state`,
    cwd: '../worker',
    url: `https://127.0.0.1:${PORT}/sign-in`,
    ignoreHTTPSErrors: true,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
