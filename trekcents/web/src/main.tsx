import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'virtual:tokens.css';
import './styles.css';
import { App } from './App';
import { initLanguage } from './i18n';
import { applyTheme, readTheme } from './theme/useTheme';

applyTheme(readTheme());
initLanguage();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
