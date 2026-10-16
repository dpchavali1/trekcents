import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-pool-workers';
import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.join(__dirname, 'migrations'));
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.toml' },
        miniflare: { bindings: { TEST_MIGRATIONS: migrations, JWT_SECRET: 'test-secret-test-secret-test-secret!', RECEIPT_SECRET: 'receipt-secret-receipt-secret-receipt!', SESSION_SECRET: 'session-secret-session-secret-session!', WEB_AUTH_MODE: 'mock', ENVIRONMENT: 'test', FEATURES_ON: '' } }, // tests assert the reader-safe default, whatever production has switched on
      }),
    ],
    test: {
      fileParallelism: false, // files share one storage; migrations must not be applied concurrently
      setupFiles: ['./test/apply-migrations.ts'],
    },
  };
});
