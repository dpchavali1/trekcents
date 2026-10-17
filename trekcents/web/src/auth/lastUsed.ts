export type SignInMethod = 'google' | 'email';
const KEY = 'trekcents.lastSignIn';

/** Per-browser convenience only: which sign-in this browser last used. It says nothing about any account. */
export function lastUsedMethod(): SignInMethod | null {
  try { const v = localStorage.getItem(KEY); return v === 'google' || v === 'email' ? v : null; } catch { return null; }
}
export function rememberMethod(method: SignInMethod) {
  try { localStorage.setItem(KEY, method); } catch { /* storage unavailable: the tag just doesn't show */ }
}
