import { useState } from 'react';
import { Link } from 'react-router';
import { currentLanguage } from '@shared/i18n/core';
import { WHATS_NEW_ID, shouldShowWhatsNew, visibleWhatsNew } from '@shared/help/highlights';
import { t, useLanguage } from '../i18n';

const KEY = 'trekcents.whatsNew.seen';

// Storage can be blocked or full; then the card simply does not show (never nag, never throw).
export function whatsNewDue(): boolean {
  try { return shouldShowWhatsNew(localStorage.getItem(KEY)); } catch { return false; }
}

// A short, dismissible card on Home, shown once per release. It sits in the page flow and never blocks anything.
export function WhatsNew() {
  useLanguage();
  const lang = currentLanguage();
  const [due, setDue] = useState(whatsNewDue);
  const items = visibleWhatsNew('web');
  if (!due || !items.length) return null;
  const dismiss = () => { setDue(false); try { localStorage.setItem(KEY, WHATS_NEW_ID); } catch { /* shown again next visit at worst */ } };
  return (
    <section className="card stack whats-new" aria-labelledby="whats-new-title">
      <div className="whats-new-head">
        <h2 id="whats-new-title">{t("What's new in MoniSplit")}</h2>
        <button type="button" className="btn secondary" onClick={dismiss}>{t('Got it')}</button>
      </div>
      <ul className="whats-new-list">
        {items.map((x) => <li key={x.id}><strong>{x.headline[lang]}</strong><span>{x.proof[lang]}</span></li>)}
      </ul>
      <p><Link className="link" to="/help">{t('Open Help')}</Link> · {t('Steps for each are on the Help page.')}</p>
    </section>
  );
}
