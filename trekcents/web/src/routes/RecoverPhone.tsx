import { useState } from 'react';
import { Navigate } from 'react-router';
import { createRecoveryCode, type ApiError } from '../auth/api';
import { useSession } from '../auth/session';
import { SessionUnavailable } from '../auth/Unavailable';
import { t, useLanguage } from '../i18n';

// Signed-in side of account recovery: makes the short-lived code a reinstalled phone types into Settings > Recover my trips.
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
      setError((e as ApiError).status === 429 ? t('Too many tries. Wait a while and try again.') : t('Could not get a code. Check your connection and try again.'));
    } finally { setBusy(false); }
  };

  return (
    <section className="card stack full">
      <h1>{t('Recover your trips on a new phone')}</h1>
      <p>{t('Installed MoniSplit on a new phone, or reinstalled it? Get a code here, then open Settings on the phone and choose "Recover my trips".')}</p>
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
