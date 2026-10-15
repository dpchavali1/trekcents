import { currentLanguage } from '@shared/i18n/core';
import { visibleHighlights } from '@shared/help/highlights';
import { t, useLanguage } from '../i18n';

// Benefit-led tiles for the public page. Each says something MoniSplit does today; tiles for features that are
// switched off in this build are left out.
export function Highlights() {
  useLanguage();
  const lang = currentLanguage();
  return (
    <section className="highlights stack" aria-labelledby="highlights-title">
      <span className="eyebrow">{t('Why MoniSplit')}</span>
      <h2 id="highlights-title">{t('Highlights')}</h2>
      <ul className="highlight-tiles">
        {visibleHighlights().map((x) => (
          <li key={x.id} className="highlight-tile">
            <h3>{x.headline[lang]}</h3>
            <p>{x.proof[lang]}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
