import { useEffect, useState } from 'react';
import { Turnstile } from '../components/Turnstile';
import { t, useLanguage } from '../i18n';

// Opened by the MoniSplit app in the phone's browser session (docs/TURNSTILE_PLAN.md): runs the Cloudflare check, then
// hands the token back to the app through its monisplit:// link. Nothing is stored here and no account is involved.
const APP_REDIRECT = 'monisplit://turnstile';
export const appRedirectUrl = (token: string) => `${APP_REDIRECT}?token=${encodeURIComponent(token)}`;

export function Verify({ go = (url: string) => window.location.replace(url) }: { go?: (url: string) => void }) {
  useLanguage();
  const [token, setToken] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { document.title = `${t('Security check')} · MoniSplit`; }, []);
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots'; meta.content = 'noindex';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
  useEffect(() => { if (token) go(appRedirectUrl(token)); }, [token, go]);
  return (
    <main className="stack auth-card" style={{ margin: '3rem auto', maxWidth: '28rem', padding: '1rem' }}>
      <h1>{t('Security check')}</h1>
      <p role="status">{token ? t('Done. Returning you to the MoniSplit app…') : failed ? t("The check couldn't load. Close this page, check your connection, and try again.") : t('One moment while we check that you are a person.')}</p>
      <Turnstile onToken={(tk) => { setToken(tk); if (!tk) setFailed(true); }} />
      {token && <a className="link" href={appRedirectUrl(token)}>{t('Open the MoniSplit app')}</a>}
    </main>
  );
}
