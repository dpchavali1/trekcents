import { useState } from 'react';
import { Navigate } from 'react-router';
import { createRecoveryCode, type ApiError } from '../auth/api';
import { useSession } from '../auth/session';
import { SessionUnavailable } from '../auth/Unavailable';
import { t, useLanguage } from '../i18n';

const RETIRED = 'Recovery codes are no longer used. Use "Also sign in with email" on your Account page, then sign in with that address on the new phone.';

// Signed-in side of account recovery: makes the short-lived code a reinstalled phone types into Settings > Recover my trips.
// Only for accounts without email sign-in (identity 2.7).
export function RecoverPhone() {
  useLanguage();
  const { state } = useSession();
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (state.status === 'out') return <Navigate to="/sign-in" replace />;
  if (state.status === 'loading') return <p aria-live="polite">{t('Loading…')}</p>;
  if (state.status === 'unavailable') return <SessionUnavailable />;

  const get = async () => {
    setBusy(true); setError(null);
    try { setCode((await createRecoveryCode()).code); } catch (e) {
      setCode(null);
      setError((e as ApiError).code === 'USE_EMAIL_SIGN_IN' ? t(RETIRED)
        : (e as ApiError).status === 429 ? t('Too many tries. Wait a while and try again.') : t('Could not get a code. Check your connection and try again.'));
    } finally { setBusy(false); }
  };

  // 2.7: an account with email sign-in recovers by signing in with it on the new phone; no code, and other phones stay signed in.
  const email = state.session.methods?.email;
  if (email) return (
    <section className="card stack full">
      <h1>{t('Recover your groups on a new phone')}</h1>
      <p>{t('This account signs in with {0}. On the new phone, open Settings, choose "Sign in with email" and use that address. Your groups appear there, and your other phones stay signed in.', [email])}</p>
    </section>
  );

  return (
    <section className="card stack full">
      <h1>{t('Recover your groups on a new phone')}</h1>
      <p>{t('Installed MoniSplit on a new phone, or reinstalled it? Get a code here, then open Settings on the phone and choose "Recover my groups".')}</p>
      <p>{t('Your groups move to that phone, and MoniSplit stops working on any other phone signed in as you. The code works once.')}</p>
      {error && <p role="alert" className="error">{error}</p>}
      {code && (
        <div role="status">
          <p className="link-code" style={{ fontSize: '2rem', letterSpacing: '0.1em', fontWeight: 700 }}>{`${code.slice(0, 4)} ${code.slice(4)}`}</p>
          <p>{t('Enter this code on the phone within 5 minutes.')}</p>
        </div>
      )}
      <button className="btn" type="button" disabled={busy} onClick={() => void get()}>{code ? t('Get a new code') : t('Get a recovery code')}</button>
    </section>
  );
}
