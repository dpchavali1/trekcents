import { LANGUAGES, setLanguage, t, useLanguage, type Language } from '../i18n';
import { Link } from 'react-router';
import { applyFontPercent, applyTheme, FONT_STEPS, readFontPercent, readTheme, type ThemeChoice } from '../theme/useTheme';
import { useState } from 'react';

export function Preferences() {
  const lang = useLanguage();
  const [theme, setTheme] = useState<ThemeChoice>(readTheme);
  const [percent, setPercent] = useState(readFontPercent);
  // Hindi and Telugu strings download on first use: the picker shows the choice as loading until it applies.
  const [switching, setSwitching] = useState<Language | null>(null);
  const [langFailed, setLangFailed] = useState(false);
  const chooseLanguage = (next: Language) => {
    setLangFailed(false);
    setSwitching(next);
    setLanguage(next).catch(() => setLangFailed(true)).finally(() => setSwitching(null));
  };
  const step = (delta: number) => {
    const next = FONT_STEPS[Math.min(FONT_STEPS.length - 1, Math.max(0, FONT_STEPS.indexOf(percent as (typeof FONT_STEPS)[number]) + delta))];
    setPercent(next);
    applyFontPercent(next);
  };
  return (
    <div className="prefs">
      <label>
        <span className="sr-only">{t('Language')}{switching && ` ${t('Loading…')}`}</span>
        <select value={switching ?? lang} disabled={switching !== null} aria-busy={switching !== null} onChange={(e) => chooseLanguage(e.target.value as Language)}>
          {LANGUAGES.map((l) => <option key={l.code} value={l.code} lang={l.code}>{l.label}</option>)}
        </select>
      </label>
      {langFailed && <span role="alert" className="prefs-note">{t("Couldn't load that language. Check your connection and try again.")}</span>}
      <label>
        <span className="sr-only">{t('Theme')}</span>
        <select value={theme} onChange={(e) => { const v = e.target.value as ThemeChoice; setTheme(v); applyTheme(v); }}>
          <option value="system">{t('System')}</option>
          <option value="light">{t('Light')}</option>
          <option value="dark">{t('Dark')}</option>
        </select>
      </label>
      <div className="font-steps" role="group" aria-label={t('Text size')}>
        <button type="button" className="btn secondary" onClick={() => step(-1)} disabled={percent === FONT_STEPS[0]} aria-label={`A− ${t('Smaller text')}`}>A−</button>
        <button type="button" className="btn secondary" onClick={() => step(1)} disabled={percent === FONT_STEPS[FONT_STEPS.length - 1]} aria-label={`A+ ${t('Larger text')}`}>A+</button>
      </div>
      <Link className="link" to="/help">{t('Help')}</Link>
    </div>
  );
}
