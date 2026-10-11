import { currentLanguage } from '@shared/i18n/core';
import { HELP_VIDEOS, helpFor } from '@shared/help/content';
import { t, useLanguage } from '../i18n';

export function Help() {
  useLanguage();
  const lang = currentLanguage();
  return (
    <div className="stack">
      <section className="card stack">
        <h1>{t('Help')}</h1>
        <p>{t('Answers for common situations. Tap a question to open it.')}</p>
        <p>{t('Suggested payments are records for your group. MoniSplit does not transfer money.')}</p>
      </section>
      <section className="card stack" aria-labelledby="help-videos">
        <h2 id="help-videos">{t('Video guides')}</h2>
        {HELP_VIDEOS.map((v) => (
          <details key={v.id} className="help-item">
            <summary>{v.title[lang]}</summary>
            <video controls preload="none" playsInline src={`/tutorials/${v.id}.mp4`} aria-label={v.title[lang]} style={{ width: '100%', maxWidth: 320, borderRadius: 12 }} />
          </details>
        ))}
      </section>
      {helpFor('web').map((group) => (
        <section key={group.id} className="card stack" aria-labelledby={`help-${group.id}`}>
          <h2 id={`help-${group.id}`}>{group.title[lang]}</h2>
          {group.entries.map((entry) => (
            <details key={entry.id} className="help-item" id={`help-${entry.id}`}>
              <summary>{entry.q[lang]}</summary>
              <p>{entry.a[lang]}</p>
            </details>
          ))}
        </section>
      ))}
    </div>
  );
}
