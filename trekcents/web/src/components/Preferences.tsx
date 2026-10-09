import { LANGUAGES, setLanguage, t, useLanguage, type Language } from '../i18n';
import { applyTheme, readTheme, type ThemeChoice } from '../theme/useTheme';
import { useState } from 'react';

export function Preferences() {
  const lang = useLanguage();
  const [theme, setTheme] = useState<ThemeChoice>(readTheme);
  return (
    <div className="prefs">
      <label>
        <span className="sr-only">{t('Language')}</span>
        <select value={lang} onChange={(e) => setLanguage(e.target.value as Language)}>
          {LANGUAGES.map((l) => <option key={l.code} value={l.code} lang={l.code}>{l.label}</option>)}
        </select>
      </label>
      <label>
        <span className="sr-only">{t('Theme')}</span>
        <select value={theme} onChange={(e) => { const v = e.target.value as ThemeChoice; setTheme(v); applyTheme(v); }}>
          <option value="system">{t('System')}</option>
          <option value="light">{t('Light')}</option>
          <option value="dark">{t('Dark')}</option>
        </select>
      </label>
    </div>
  );
}
