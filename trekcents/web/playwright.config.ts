import { defineConfig, devices } from '@playwright/test';

// The Worker serves the built web app and the API from one origin, on a throwaway local D1/R2 store.
// Served over local HTTPS because the session cookie is `Secure` and WebKit does not exempt http://127.0.0.1.
// `npm run e2e` builds first (see package.json), because wrangler serves ../web/dist.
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
    command: `rm -rf ../web/.e2e-state && npx wrangler d1 migrations apply trekcents --local --persist-to ../web/.e2e-state && npx wrangler dev --local --port ${PORT} --ip 127.0.0.1 --local-protocol https --persist-to ../web/.e2e-state`,
    cwd: '../worker',
    url: `https://127.0.0.1:${PORT}/sign-in`,
    ignoreHTTPSErrors: true,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
