import { t } from '../i18n';

export function CaptureHeroDemo() {
  return (
    <aside className="capture-demo" aria-label={t('Example shared payment ready to add')}>
      <div className="capture-demo-source">
        <span className="capture-demo-kicker">{t('Shared payment')}</span>
        <strong>{t('Uber')}</strong>
        <span className="capture-demo-amount">$28.42</span>
      </div>
      <div className="capture-demo-arrow" aria-hidden="true">↓</div>
      <div className="capture-demo-review">
        <span className="capture-demo-status">{t('Ready to add')}</span>
        <div className="capture-demo-title">
          <div><strong>{t('Uber')}</strong><small>{t('Transport')}</small></div>
          <strong>$28.42</strong>
        </div>
        <dl>
          <div><dt>{t('Group')}</dt><dd>{t('Chicago Trip')}</dd></div>
          <div><dt>{t('Paid by')}</dt><dd>{t('You')}</dd></div>
          <div><dt>{t('Split with')}</dt><dd>{t('Everyone')}</dd></div>
        </dl>
        <span className="capture-demo-button">{t('Add expense')}</span>
      </div>
      <p className="capture-demo-footnote">{t('Nothing is added until you approve it.')}</p>
    </aside>
  );
}
