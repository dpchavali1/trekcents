import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'virtual:tokens.css';
import './styles.css';
import { App } from './App';
import { getConfig } from './auth/api';
import { applyCachedKillList, keepKillListFresh, type KillSwitchDeps } from '../../src/config/killSwitch';
import { initLanguage } from './i18n';
import { initSentry } from './observability/sentry';
import { applyFontPercent, applyTheme, readFontPercent, readTheme } from './theme/useTheme';

initSentry();
applyTheme(readTheme());
applyFontPercent(readFontPercent());
// A saved Hindi/Telugu choice fetches its strings chunk first, so the first render is already translated.
const language = initLanguage();
// Remote kill switch: the last list received applies before the first render, then a fresh one (screens that read
// a flag re-render through useFeatures). An open tab keeps re-reading it: every 15 minutes, and when it becomes
// visible or comes back online unless fetched in the last minute.
const KILL_LIST_KEY = 'monisplit.featuresOff';
const killSwitch: KillSwitchDeps = {
  read: async () => localStorage.getItem(KILL_LIST_KEY),
  write: async (v) => localStorage.setItem(KILL_LIST_KEY, v),
  fetchConfig: getConfig,
};
void Promise.all([language, applyCachedKillList(killSwitch)]).then(() => {
  createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
  keepKillListFresh(killSwitch, {
    intervalMs: 15 * 60_000,
    minGapMs: 60_000,
    onWake: (wake) => {
      const visible = () => { if (document.visibilityState === 'visible') wake(); };
      addEventListener('online', wake);
      document.addEventListener('visibilitychange', visible);
      return () => { removeEventListener('online', wake); document.removeEventListener('visibilitychange', visible); };
    },
  });
});
