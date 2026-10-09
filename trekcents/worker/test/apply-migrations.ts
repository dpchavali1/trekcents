import { applyD1Migrations, env } from 'cloudflare:test';

// Files share one runtime and storage, and their setup can still overlap: two files read "not applied yet",
// and the second one's CREATE TABLE fails. Each migration commits atomically with its record, so re-running
// skips whatever the other file already applied.
for (let attempt = 1; ; attempt++) {
  try {
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
    break;
  } catch (e) {
    if (attempt >= 5 || !/already exists/.test(String(e))) throw e;
    await new Promise((r) => setTimeout(r, 50 * attempt));
  }
}
