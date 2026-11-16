# Admin analytics setup and verification

Website traffic is available in the admin console to Operations and Security admins whose Cloudflare Access email matches their enabled MoniSplit admin session. App adoption and operational status use the existing admin database and permissions. The sign-in denial summary requires a Security admin and matching Access identity.

## Website collection and reporting

The dashboard reads existing GA4 events through the Google Analytics Data API. MoniSplit's web bundle currently has no GA4 tag. Installing the reporting secret alone will not start collection or recover historical traffic. Before enabling collection, review the consent experience, privacy notice and data inventory for the public pages. Use a dedicated GA4 web stream in each environment if collection is enabled there.

- Measure only `/`, `/help`, `/get`, `/privacy` and `/support` on the intended public hostname. The reporting Worker independently filters all reports to the configured stream, matching public hostname, and this route allowlist.
- Keep the collector off app sessions, admin pages, sign-in and account routes, invite/share links, receipts, and group/expense routes. The public and authenticated app share a web bundle. A site-wide tag or automatic history-based pageview tracking can send data from private routes. Collection needs to ensure the tag cannot continue observing private screens during client-side navigation.
- Send canonical public paths and remove query strings, fragments, identifiers and private referrer URLs before collection. Disable automatic collection that could capture those fields or form interactions. Keep Google Signals and ads personalization off. Never supply account/user IDs, emails, invite tokens, payment details, amounts or receipts. Use consent wherever required and verify that declining or withdrawing it stops collection.
- Under Google Cloud, enable the **Google Analytics Data API** and create a dedicated service account. In **GA4 → Admin → Property access management**, grant the account **Viewer** access to the matching property. The Worker uses the `analytics.readonly` scope. Do not use the admin Google sign-in client, a Firebase admin account, or a Measurement Protocol secret.
- In a secure location outside the repository, prepare a JSON file with four string fields. `propertyId` is the numeric GA4 property ID. `streamId` is the numeric web stream ID, distinct from the browser measurement ID starting with `G-`. Copy `client_email` and `private_key` (the PEM including its line breaks) from the service account credentials. Provision them only in the **admin** Worker. Use separate properties, service accounts, and secrets for staging and production. Only a staging-host report can be displayed by staging.

From `trekcents/worker`, configure the staging Worker using the approved credentials:

```sh
pnpm exec wrangler secret put ADMIN_GA4_CONFIG -c wrangler.admin.toml --env staging < /secure/location/staging-ga4.json
```

Wrangler's `secret put` creates and deploys a Worker version. If the Worker does not yet exist, first deploy the verified staging build with reporting disabled, then configure its secret. To enable reporting in production after staging verification and release approval, use the production credentials and `--env ""`. To disable reporting, remove `ADMIN_GA4_CONFIG` from the corresponding admin Worker. Rotate the service account key by replacing the secret, verifying reports, and revoking the previous key in Google Cloud. The Worker never returns the key, OAuth bearer token, GA property or stream IDs, or upstream error bodies. Search for `ga4-report-failed` in the admin Worker’s logs for a sanitized reason and upstream HTTP status.

## Read the numbers

| View | Source and coverage |
| --- | --- |
| Website visitors, visits, pageviews | GA4 total users, sessions and web pageviews for the public pages. Period visitors are distinct per GA4, so daily visitor counts cannot be added to calculate period visitors. |
| Engagement | GA4 new users, engaged sessions, engagement rate, and average session duration in seconds. |
| Geography, channels, devices and pages | Up to 20 rows each, with country or country and region. Each displayed geography row has at least five visitors. Traffic channels come from GA4's default session channel group. Source and medium rows are limited to recognized labels because UTM fields can contain arbitrary input. |
| Date range and freshness | 7, 30 or 90 complete days in the GA4 property time zone. GA4 may still be processing recent data. Counts can also be limited by GA thresholds, grouping, or sampling. Successful aggregate responses are held in Worker memory for up to five minutes. No report values are persisted or publicly cached. Empty or unavailable reports are displayed without invented counts. |
| App adoption | Stored D1 daily UTC counts of new sign-in identities, active writers, groups created, and expenses added. A new identity can also be a linked existing account. Active writers completed an operation in a live group, so this does not measure read-only sessions. Daily snapshots and backfill depend on the existing admin cron and data still present in D1. Deleted data can limit backfilled history. Device retention uses its existing eight-week cohort view. |
| Operations and security | D1 check, receipt status counts, job runs and alerts, including the audit checkpoint. The sign-in summary counts only `auth.login_denied` events recorded by the admin Worker. Cloudflare Access policy blocks and Worker request/error rates are available in Cloudflare observability. The console has no count of all failed requests or native installations. |

## Verify in staging before release

1. Use the repo's `scripts/deploy-admin.sh staging` from the application directory with a clean reviewed commit. It builds the dashboard, backs up D1, applies migrations (including `0028_admin_sign_in_denials.sql`), and deploys the staging Worker. Use the existing Access and admin session setup described in [ADR-005](ADRs/ADR-005-admin.md).
2. Check the public page instrumentation with test traffic and consent workflows. Use GA4 DebugView or Realtime to confirm pageviews, and inspect outgoing requests for the allowed paths and sanitized attribution. Send no personal or financial content as test data. Wait for those events to appear in completed-day GA4 reporting.
3. In the staging admin console, use an Operations or Security admin with the same email in Access and MoniSplit. Compare 7/30/90-day website totals against GA4 with the equivalent stream, host and path filters and the same property time zone. Confirm daily charts and breakdowns, the country/region filter, and behavior with sparse geography data. If a report returns a configuration error, check Viewer access, the property and stream IDs, and report compatibility in the live property.
4. Check that a signed-out request is gated, a support-only admin is denied website reports, and an Operations admin is denied the sign-in denial summary. Confirm the report stays private with `Cache-Control: private, no-store`. Verify the empty, retry and missing-configuration states. Confirm adoption data and recent job runs are present for the staging database.
5. Once staging passes, merge via the normal review and CI process and run `scripts/deploy-admin.sh production` from the verified `main` commit. Smoke-test the production admin URL and aggregates, and verify the consumer and admin Workers still use their respective environment bindings. If a release must be backed out, use the [backup and rollback runbook](RUNBOOK_BACKUP_ROLLBACK.md).

References: [GA4 reporting schema](https://developers.google.com/analytics/devguides/reporting/data/v1/api-schema), [Data API compatibility check](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/checkCompatibility), [Google service account OAuth](https://developers.google.com/identity/protocols/oauth2/service-account).
