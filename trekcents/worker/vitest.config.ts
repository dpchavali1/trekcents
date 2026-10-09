import { defineWorkersConfig, readD1Migrations } from '@cloudflare/vitest-pool-workers/config';
import path from 'node:path';

export default defineWorkersConfig(async () => {
  const migrations = await readD1Migrations(path.join(__dirname, 'migrations'));
  return {
    test: {
      fileParallelism: false, // files share one storage; migrations must not be applied concurrently
      setupFiles: ['./test/apply-migrations.ts'],
      poolOptions: {
        workers: {
          isolatedStorage: false, // isolated storage trips over R2's SQLite -shm files; tests use unique ids instead
          wrangler: { configPath: './wrangler.toml' },
          miniflare: { bindings: { TEST_MIGRATIONS: migrations, JWT_SECRET: 'test-secret-test-secret-test-secret!', RECEIPT_SECRET: 'receipt-secret-receipt-secret-receipt!', SESSION_SECRET: 'session-secret-session-secret-session!', WEB_AUTH_MODE: 'mock' } },
        },
      },
    },
  };
});
