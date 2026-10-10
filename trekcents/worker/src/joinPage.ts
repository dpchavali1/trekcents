// GET /join/:token — the https:// form of an invite, so chat apps make it tappable. The page only
// hands the token on to the app (monisplit://join/<token>); it never looks the invite up, so it
// reveals nothing about the group and costs no database read. Both ways in are buttons the user taps: no automatic redirect.
import { INVITE_TOKEN } from '../../src/domain/groupCommands';

const PACKAGE = 'com.trekcents.app';

const page = (token: string, host: string, appOrigin?: string) => {
  const app = `monisplit://join/${token}`;
  // Chrome on Android opens the installed app from an intent: URL; elsewhere the scheme link is used.
  const intent = `intent://join/${token}#Intent;scheme=monisplit;package=${PACKAGE};end`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Join a group on MoniSplit</title>
<style>
  :root { color-scheme: light dark; --bg: #f7f7f5; --fg: #1c1c1a; --muted: #5f5f5a; --accent: #1f6f5c; --card: #fff; }
  @media (prefers-color-scheme: dark) { :root { --bg: #121211; --fg: #ededea; --muted: #a3a39d; --accent: #5cc2a6; --card: #1d1d1b; } }
  body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.5 system-ui, sans-serif; }
  main { max-width: 28rem; margin: 0 auto; padding: 48px 16px; }
  .card { background: var(--card); border-radius: 16px; padding: 24px; }
  h1 { font-size: 1.4rem; margin: 0 0 8px; }
  p { color: var(--muted); margin: 0 0 16px; }
  a.button { display: block; text-align: center; background: var(--accent); color: #fff; padding: 14px; border-radius: 12px; text-decoration: none; font-weight: 600; }
  code { display: block; word-break: break-all; padding: 12px; border-radius: 8px; background: var(--bg); color: var(--fg); font-size: 0.9rem; user-select: all; }
</style>
</head>
<body>
<main><div class="card">
  <h1>Join a group on MoniSplit</h1>
  <p>You were invited to split expenses. Opening this in MoniSplit shows which group it is before you join.</p>
  ${appOrigin ? `<p><a class="button" href="${appOrigin}/join/${token}?web=1">Open in browser</a></p>\n  ` : ''}<p><a class="button" id="open" href="${app}">Open in MoniSplit app</a></p>
  <p><strong>Already use MoniSplit on your phone?</strong> To see your phone groups in the browser, sign in on the web, choose <strong>Link my phone</strong>, and enter the code from your phone's Settings, <strong>Use MoniSplit on the web</strong>.</p>
  <p>Nothing happens? Install MoniSplit, then tap <strong>Join with code</strong> and paste this link:</p>
  <code>https://${host}/join/${token}</code>
</div></main>
<script>
  if (/Android/i.test(navigator.userAgent)) document.getElementById('open').href = ${JSON.stringify(intent)};
</script>
</body>
</html>`;
};

// `appOrigin` is the web app's canonical origin (APP_ORIGIN, owner decision D4); unset until then, so no browser link is offered.
export function joinPage(token: string, host: string, appOrigin?: string): Response {
  if (!INVITE_TOKEN.test(token)) return new Response('Not found.', { status: 404 });
  if (appOrigin && !/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(appOrigin)) appOrigin = undefined; // config typo: offer no link rather than a broken one
  return new Response(page(token, host, appOrigin), {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-robots-tag': 'noindex',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
    },
  });
}
