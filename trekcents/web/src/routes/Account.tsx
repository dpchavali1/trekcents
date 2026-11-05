import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router';
import { SessionUnavailable } from '../auth/Unavailable';
import { call } from '../auth/api';
import { useSession } from '../auth/session';
import { signedInAs } from '../auth/signedInAs';
import { t, useLanguage } from '../i18n';
import { DeleteAccount } from './DeleteAccount';
import { EmailSignIn } from './EmailSignIn';
import { PayHandlesForm } from './PayHandlesForm';
import { HelpLink } from '../components/HelpLink';
import { Icon } from '../components/Icon';

/** Account-wide name: a default for "your name" when creating a group. It never renames you inside a group. */
function ProfileName() {
  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  useEffect(() => {
    let live = true;
    call<{ displayName: string | null }>('v2GetProfile', {}).then((r) => { if (live) { setSaved(r.displayName); setDraft(r.displayName ?? ''); } }).catch(() => {});
    return () => { live = false; };
  }, []);
  const save = async (ev: FormEvent) => {
    ev.preventDefault();
    setState('saving');
    try {
      const r = await call<{ displayName: string | null }>('v2SetProfile', { displayName: draft.trim() });
      setSaved(r.displayName); setDraft(r.displayName ?? ''); setState('saved');
    } catch { setState('failed'); }
  };
  return (
    <form className="stack full" onSubmit={(e) => void save(e)}>
      <label className="field">{t('Your name')}
        <input maxLength={40} value={draft} onChange={(e) => { setDraft(e.target.value); setState('idle'); }} />
      </label>
      <small>{t("Used as your name when you create or join a group. Changing it doesn't rename you in groups you're already in.")}</small>
      <button type="submit" className="btn secondary" disabled={state === 'saving' || draft.trim() === (saved ?? '')}>{t('Save name')}</button>
      {state === 'saved' && <p role="status" className="saved-note"><Icon name="check" size={16} />{' '}{t('Saved.')}</p>}
      {state === 'failed' && <p role="alert" className="error">{t("Couldn't save. Check your connection.")}</p>}
    </form>
  );
}

/** One place for everything about the account itself: who you are, how you sign in, your phone, and deleting it. */
export function Account() {
  useLanguage();
  const { state, signOut } = useSession();
  const [signOutError, setSignOutError] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  if (state.status === 'out') return <Navigate to="/" replace />;
  if (state.status === 'loading') return <p aria-live="polite">{t('Loading…')}</p>;
  if (state.status === 'unavailable') return <SessionUnavailable />;
  const { session } = state;
  const hasEmail = session.methods?.providers.includes('email') ?? false;

  return (
    <div className="account-page stack full">
      <div className="page-heading stack">
        <Link className="link" to="/"><Icon name="arrow-left" size={16} /> {t('Your groups')}</Link>
        <div className="sheet-head"><h1>{t('Account')}</h1><HelpLink to="signin" label={t('Help with {0}', [t('Account')])} /></div>
      </div>
      <section className="card stack full" aria-labelledby="acct-signed-in">
        <h2 id="acct-signed-in">{t('Signed in')}</h2>
        <p>{signedInAs(session)}</p>
        <button type="button" className="btn secondary" disabled={signingOut} onClick={() => {
          setSigningOut(true); setSignOutError(false);
          void signOut().catch(() => setSignOutError(true)).finally(() => setSigningOut(false));
        }}>{t('Sign out')}</button>
        {signOutError && <p role="alert" className="error">{t('Could not sign out. Check your connection and try again.')}</p>}
      </section>
      <section className="card stack full" aria-labelledby="acct-profile">
        <h2 id="acct-profile">{t('Profile')}</h2>
        <ProfileName />
      </section>
      <section className="card stack full" aria-labelledby="acct-pay">
        <h2 id="acct-pay">{t('Get paid back')}</h2>
        <PayHandlesForm key={session.uid} uid={session.uid} />
      </section>
      {session.methods && (
        <section className="card stack full" aria-labelledby="acct-methods">
          <h2 id="acct-methods">{t('Sign-in methods')}</h2>
          <EmailSignIn methods={session.methods} />
        </section>
      )}
      {/* The server refuses link/recovery codes for an account with email sign-in; it signs in with that address instead. */}
      {!hasEmail && (
        <section className="card stack full" aria-labelledby="acct-phone">
          <h2 id="acct-phone">{t('Phone')}</h2>
          <p>{t('Use a code from your phone to bring its groups here, or recover your groups on a new phone.')}</p>
          <div className="account-actions">
            <Link className="link" to="/link">{t('Link my phone')}</Link>
            <Link className="link" to="/recover">{t('Recover on a new phone')}</Link>
          </div>
        </section>
      )}
      <section className="card stack full danger-zone" aria-labelledby="acct-danger">
        <h2 id="acct-danger">{t('Danger zone')}</h2>
        <DeleteAccount />
      </section>
    </div>
  );
}
