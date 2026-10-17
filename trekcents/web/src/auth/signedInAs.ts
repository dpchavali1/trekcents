import { t } from '../i18n';
import type { SessionInfo } from './api';

/** "Signed in with Google as a@b.co" when the account has exactly one sign-in method; otherwise the neutral wording. */
export function signedInAs(s: SessionInfo): string {
  const who = s.email ?? s.uid;
  const p = s.methods?.providers ?? [];
  if (p.length === 1 && p[0] === 'google') return t('Signed in with Google as {0}', [who]);
  if (p.length === 1 && p[0] === 'email') return t('Signed in with an email code as {0}', [who]);
  return t('Signed in as {0}', [who]);
}
