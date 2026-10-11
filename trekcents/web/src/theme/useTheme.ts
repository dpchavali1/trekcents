export type ThemeChoice = 'system' | 'light' | 'dark';
const KEY = 'trekcents.theme';

export function readTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch { return 'system'; }
}

export function applyTheme(choice: ThemeChoice) {
  if (choice === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', choice);
  try { choice === 'system' ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, choice); } catch { /* storage unavailable */ }
}

// Text size steps (percent of the browser default), shared with the phone app's scale.
export const FONT_STEPS = [85, 100, 115, 130, 150] as const;
const FONT_KEY = 'trekcents.fontScale';

export function readFontPercent(): number {
  try {
    const v = Number(localStorage.getItem(FONT_KEY));
    return (FONT_STEPS as readonly number[]).includes(v) ? v : 100;
  } catch { return 100; }
}

export function applyFontPercent(percent: number) {
  document.documentElement.style.fontSize = percent === 100 ? '' : `${percent}%`;
  try { percent === 100 ? localStorage.removeItem(FONT_KEY) : localStorage.setItem(FONT_KEY, String(percent)); } catch { /* storage unavailable */ }
}
