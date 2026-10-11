import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'virtual:tokens.css';
import './styles.css';
import { App } from './App';
import { initLanguage } from './i18n';
import { applyFontPercent, applyTheme, readFontPercent, readTheme } from './theme/useTheme';

applyTheme(readTheme());
applyFontPercent(readFontPercent());
initLanguage();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
