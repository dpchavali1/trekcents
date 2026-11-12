import { t, useLanguage } from '../i18n';

// Files live in web/public/promo. Bump the version when re-cutting: /promo/* is cached for a week.
const VERSION = 'v1';

// What the video shows, slide by slide. It has no audio, so this is the full text alternative.
const SLIDES: readonly (readonly [string, string])[] = [
  ['Just share the payment', 'MoniSplit reads it. You confirm before it is added'],
  ['Every group, one glance', 'See who owes you across all your groups'],
  ['Add expenses your way', 'Scan a bill, paste a payment, or type it'],
  ['A bill in seconds', 'Amount, who paid, done. Shares worked out'],
  ['Split it any way', 'Equally, by shares or by percentage'],
  ['Spent abroad?', 'Foreign currency converted for you'],
  ['Know who owes whom', 'Your next payment, front and centre'],
  ['Settle up simply', 'The fewest payments to square everyone up'],
  ['See where it went', 'Your share by month, category and group'],
];

/** The 28-second app tour, in the page language. Nothing downloads until the visitor presses play. */
export function PromoVideo() {
  const lang = useLanguage();
  const base = `/promo/monisplit-${VERSION}-${lang}`;
  return (
    <figure className="promo-video stack">
      {/* key: a language change swaps the source, which a mounted <video> would otherwise ignore */}
      <video key={lang} controls playsInline muted preload="none" poster={`${base}.jpg`} aria-label={t('MoniSplit app tour, 28 seconds, no sound')}>
        <source src={`${base}.mp4`} type="video/mp4" />
      </video>
      <details className="promo-transcript">
        <summary>{t('What the video shows')}</summary>
        <ol>
          {SLIDES.map(([title, sub]) => <li key={title}><strong>{t(title)}</strong> {t(sub)}</li>)}
        </ol>
      </details>
    </figure>
  );
}
