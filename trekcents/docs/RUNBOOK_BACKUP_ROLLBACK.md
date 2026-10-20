# Backup, restore and rollback

## Before every deploy
`scripts/deploy.sh` runs `wrangler d1 export` into `backups/` (git-ignored) before applying migrations and aborts if the dump is empty. Keep the latest dump until the release is verified.

## Restore D1
Migrations are forward-only, so recovery is a restore, not a down-migration.
1. D1 Time Travel (preferred, point in time): `npx wrangler d1 time-travel restore <db> --timestamp=<ISO time> [--env staging]`. Use `time-travel info` first to see the retention window and current bookmark.
2. From a dump: create a fresh database, `npx wrangler d1 execute <new-db> --remote --file backups/<dump>.sql`, then point `database_id` in `worker/wrangler.toml` at it and redeploy.
3. Rehearse on staging (`trekcents-staging`) before the first production release.

## Roll back the Worker
`cd worker && npx wrangler rollback [version-id]` reverts code only. If the bad release applied a migration, restore the database as above first or confirm the previous Worker tolerates the new schema.

## Switch a feature off without a release
Set `FEATURES_OFF` (and remove it from `FEATURES_ON` for server-gated features) in `worker/wrangler.toml`, then `wrangler deploy`. Clients cache `/v1/config` for 5 minutes.

## Receipts (R2)
Deleted receipts are removed by the nightly cron. Enable R2 object versioning or a periodic copy if receipts must be recoverable; none is configured in this repo.

## Logs
Workers Logs are on (`[observability]`); live view: `npx wrangler tail`. There is no crash reporter in the app yet.
