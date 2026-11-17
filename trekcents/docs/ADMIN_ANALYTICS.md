# Admin analytics setup and verification

Website traffic is available in the admin console to Operations and Security admins whose Cloudflare Access email matches their enabled MoniSplit admin session. App adoption and operational status use the existing admin database and permissions. The sign-in denial summary requires a Security admin and matching Access identity.

## Website traffic (Cloudflare analytics)

The dashboard reads Cloudflare's own request analytics for the zone (`httpRequestsAdaptiveGroups` in the GraphQL Analytics API): requests Cloudflare already serves for the site. Nothing is added to the website. No tag, beacon, cookie or third party runs in visitors' browsers, and the Worker stores no report values. This keeps the privacy policy's "no analytics service, no tracking" statement true. Cloudflare is already the listed provider that serves MoniSplit. Keep Cloudflare **Web Analytics** (the RUM beacon) and any auto-injected beacon off for the zone. That beacon would add browser-side collection.

- **What is counted.** Only GET requests from visitors (`requestSource: eyeball`) to `/`, `/help`, `/get`, `/privacy` and `/support` on the admin console's public host and its `www.` name (`monisplit.com` for production, `staging.monisplit.com` for staging; the consumer Worker serves `www.` without redirecting), with HTTP 200 or 304. Bots are left out with the fields the zone's Free plan offers (checked against the live dataset on 16 Nov 2026; bot score, ASN and JA3/JA4 are not available): verified bots (`verifiedBotCategory` not empty), and user-agent classes that are not browsers (`userAgentBrowser` `Unknown`, `Curl`, `ChromeHeadless`, or containing `Bot`, which catches unverified crawlers posing as GoogleBot or BingBot). `Unknown` is mostly scanners (Palo Alto, LeakIX, Censys), scripts (Python, Go) and link previews (WhatsApp, Play Store); over the 30 days to 16 Nov these filters removed about a third of page views. Optionally, exact IP addresses in `ADMIN_TRAFFIC_EXCLUDE_IPS` are left out too (below). The Worker filters again after the query, so no other path can appear even if returned. The web app falls back to the SPA for unknown paths, so the path allowlist is what keeps app, invite and group routes out.
- **Limits.** Cloudflare keeps about 31 days on every plan, so the page offers 7 and 30 complete UTC days. The Worker reads the zone's dataset limits (`settings` node: longest query window, oldest readable time, row cap) and splits the range to fit. When retention cuts the range short, or a window reaches the row cap, the page says so. Plan limits are cached for an hour and reports for five minutes, in Worker memory only.
- **Token.** In the Cloudflare dashboard → **My Profile → API Tokens → Create Token → Custom token**, grant **Zone → Analytics → Read** and **Zone → Zone → Read**, with **Zone Resources: Include → Specific zone → monisplit.com**. Nothing else. One token covers production and staging, which are hosts in the same zone, but separate tokens per environment are easier to revoke.

From `trekcents/worker`, add it to the **admin** Worker (it prompts for the value; never commit it):

```sh
pnpm exec wrangler secret put ADMIN_CF_ANALYTICS_TOKEN -c wrangler.admin.toml --env staging
pnpm exec wrangler secret put ADMIN_CF_ANALYTICS_TOKEN -c wrangler.admin.toml --env ""
```

`secret put` deploys a new version of that Worker immediately. To turn reporting off, `wrangler secret delete ADMIN_CF_ANALYTICS_TOKEN` with the same `-c` and `--env`. To rotate, create a new token, put it, check the page, then roll or delete the old token in Cloudflare. The Worker never returns the token, zone ID or upstream error text. Search for `traffic-report-failed` in the admin Worker's logs for a sanitized reason and HTTP status.

**Leave out your own visits (optional).** Put the addresses as a secret, comma or space separated, up to 20 exact IPv4 or IPv6 addresses (no ranges; `clientIP` only matches whole addresses, and home IPv6 addresses change, so check the list now and then):

```sh
pnpm exec wrangler secret put ADMIN_TRAFFIC_EXCLUDE_IPS -c wrangler.admin.toml --env ""
```

A value that is not a list of addresses turns the page into the configuration message rather than silently counting everyone. The addresses are a secret so they are not in the repository; the Worker sends them only to Cloudflare's API and never returns them. Any valid IPv6 form is accepted (including `::ffff:a.b.c.d` and leading zeros); the Worker rewrites it to the short RFC 5952 form, because Cloudflare compares `clientIP` as text. The addresses are personal data: they are listed in [DATA_INVENTORY.md](DATA_INVENTORY.md) (operator section). To remove them, `wrangler secret delete ADMIN_TRAFFIC_EXCLUDE_IPS` with the same `-c` and `--env`, then check `wrangler secret list`.

If the page says Cloudflare refused the report, check that the token is active, has both permissions, and includes the zone. "Temporarily unavailable" means Cloudflare's API failed or timed out; Refresh retries.

## Read the numbers

| View | Source and coverage |
| --- | --- |
| Website page views and visits | Estimates: Cloudflare's adaptive dataset samples requests under load and scales the counts, so small numbers are approximate. Page views are successful loads of the public pages. Visits are Cloudflare's `visits`: page views whose referrer is another site or empty, a rough count of arrivals. There is no unique-visitor or session-duration figure (that needs browser-side tracking). Known bots, crawlers, scanners and scripts are left out (see "What is counted"), but a bot that sends a normal browser user agent is still counted: Cloudflare's bot score is not available on this plan. In-app navigation between public pages after the first load is not a new request, so it is not counted. |
| Pages, countries, devices | Up to 20 rows each, sorted by page views, with page views and visits. Countries come from Cloudflare's IP geolocation (country only). Countries with fewer than five page views are grouped as \"Other\". Referring sites are not available: the zone's plan does not expose the referrer field (`clientRefererHost`) in this dataset. |
| Date range and freshness | 7 or 30 complete UTC days ending yesterday. Successful aggregate responses are held in Worker memory for up to five minutes. No report values are persisted or publicly cached. Empty or unavailable reports are displayed without invented counts. |
| App adoption | Stored D1 daily UTC counts of new sign-in identities, active writers, groups created, and expenses added. A new identity can also be a linked existing account. Active writers completed an operation in a live group, so this does not measure read-only sessions. Daily snapshots and backfill depend on the existing admin cron and data still present in D1. Deleted data can limit backfilled history. Device retention uses its existing eight-week cohort view. |
| Operations and security | D1 check, receipt status counts, job runs and alerts, including the audit checkpoint. The sign-in summary counts only `auth.login_denied` events recorded by the admin Worker. Cloudflare Access policy blocks and Worker request/error rates are available in Cloudflare observability. The console has no count of all failed requests or native installations. |

## Verify

1. Create the token and put it on the staging admin Worker (above). Deploy the reviewed branch or `main` with `scripts/deploy-admin.sh staging` from the application directory (it builds the dashboard, backs up D1, applies migrations, and deploys). Use the existing Access and admin session setup described in [ADR-005](ADRs/ADR-005-admin.md).
2. Open a few public pages on staging, then the next day open **Website traffic** with an Operations or Security admin whose Access email matches. Compare the totals with Cloudflare's dashboard (**Analytics & Logs → HTTP Traffic**, filtered to the same host and paths). Check the 7 and 30 day views, the daily table, and that no app, invite or group paths appear.
3. Check that a signed-out request is gated, a support-only admin is denied website reports, and the response carries `Cache-Control: private, no-store`. Delete the token to see the "off" message, and put a token without Analytics Read to see the configuration message.
4. Put the production token and check the production page. If a release must be backed out, use the [backup and rollback runbook](RUNBOOK_BACKUP_ROLLBACK.md).

References: [GraphQL Analytics API](https://developers.cloudflare.com/analytics/graphql-api/), [dataset limits](https://developers.cloudflare.com/analytics/graphql-api/limits/), [settings node](https://developers.cloudflare.com/analytics/graphql-api/features/discovery/settings/), [HTTP requests by hostname](https://developers.cloudflare.com/analytics/graphql-api/tutorials/end-customer-analytics/).
