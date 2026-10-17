import { useEffect, useState, type FormEvent } from 'react';
import { call, getAuthMethods, googleEnrollUrl, type ApiError, type SignInMethods } from '../auth/api';
import { useSession } from '../auth/session';
import { t } from '../i18n';

/*
 * Identity isolation 2.5: shows how this account signs in and lets a Google account add email sign-in, so the same
 * address then signs in to it on a phone (which has no Google sign-in) and here. Enrolling never merges accounts: an
 * address that already signs in to another account is refused (EMAIL_IN_USE) and nothing changes.
 */
/** Shown when creating or joining a group is refused because this account has no sign-in method (2.6). */
export const SIGN_IN_REQUIRED = 'Creating or joining a group needs email sign-in. Use "Also sign in with email" on your home page. Your existing groups keep working.';

export function EmailSignIn({ methods }: { methods: SignInMethods }) {
  const { state, refresh, signOut } = useSession();
  const elsewhere = state.status === 'in' && state.session.emailAccountElsewhere === true;
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  // Adding Google leaves the page and returns to /?google=in-use|error (nothing is shown on success: the method list updates).
  const [googleOn, setGoogleOn] = useState(false);
  const [googleResult] = useState(() => { try { return new URLSearchParams(window.location.search).get('google'); } catch { return null; } });
  useEffect(() => { getAuthMethods().then((m) => setGoogleOn(m.google), () => undefined); }, []);

  const names = methods.providers.map((p) => (p === 'email' ? t('Email ({0})', [methods.email ?? '']) : p === 'google' ? t('Google') : p));
  const run = async (fn: () => Promise<void>, network: string) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e) {
      const { status, code: c } = (e as ApiError) ?? {};
      setError(c === 'EMAIL_IN_USE' ? t('That email already signs in to a different account. Nothing was changed.')
        : c === 'EMAIL_ALREADY_ENROLLED' ? t('This account already signs in with an email address.')
        : c === 'NOT_CONFIGURED' ? t("Email sign-in isn't available right now. Try again later.")
        : c === 'AUTH_REQUIRED' ? t("That code isn't valid or has expired. Request a new one.")
        : status === 429 ? t('Too many tries. Wait a while and try again.')
        : status === 400 ? t('Enter a valid email address.')
        : network);
    } finally { setBusy(false); }
  };
  const send = (ev: FormEvent) => { ev.preventDefault(); void run(async () => { await call('v2StartEmailEnroll', { email }); setStep('code'); }, t("Couldn't send the code. Check your connection and try again.")); };
  const verify = (ev: FormEvent) => {
    ev.preventDefault();
    void run(async () => {
      const r = await call<{ email: string }>('v2VerifyEmailEnroll', { email, code });
      setAdded(r.email); setOpen(false); setStep('email'); setCode('');
      await refresh().catch(() => {}); // the new method shows once the session is re-read
    }, t("Couldn't check the code. Check your connection and try again."));
  };

  return (
    <div className="stack full">
      {names.length > 0 && <span>{t('Signs in with: {0}', [names.join(', ')])}</span>}
      {elsewhere && (
        <div className="card stack" role="note">
          <p>{t('This address also has a separate account that signs in with an email code. If your groups are missing, they are on that account.')}</p>
          <button type="button" className="btn secondary" onClick={() => void signOut().catch(() => undefined)}>{t('Sign out to use the email code')}</button>
        </div>
      )}
      {added && <p role="status">{t('{0} now signs in to this account on any phone and on the web.', [added])}</p>}
      {!methods.email && methods.providers.length === 1 && !open && (
        <p>{t('This account signs in only with Google. Add email sign-in to use the same account in the phone app, and to get in without Google.')}</p>
      )}
      {googleResult === 'in-use' && <p role="alert" className="error">{t('That Google sign-in already belongs to an account with groups or other data, so it was not added. Nothing was changed.')}</p>}
      {googleResult === 'error' && <p role="alert" className="error">{t("Couldn't add Google sign-in. Try again.")}</p>}
      {googleOn && !methods.providers.includes('google') && <a className="link" href={googleEnrollUrl('/')}>{t('Also sign in with Google')}</a>}
      {!methods.email && !open && <button type="button" className="link" onClick={() => setOpen(true)}>{t('Also sign in with email')}</button>}
      {open && (
        <div className="card stack" role="group" aria-label={t('Also sign in with email')}>
          <h3>{t('Also sign in with email')}</h3>
          {error && <p role="alert" className="error">{error}</p>}
          {step === 'email' ? (
            <form className="stack" onSubmit={send}>
              <label className="field">{t('Email address')}
                <input type="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
              </label>
              <button className="btn secondary" type="submit" disabled={busy}>{t('Send code')}</button>
            </form>
          ) : (
            <form className="stack" onSubmit={verify}>
              <label className="field">{t('Enter the 6-digit code we sent to {0}.', [email])}
                <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
              </label>
              <button className="btn secondary" type="submit" disabled={busy || code.length !== 6}>{t('Add this email')}</button>
              <button className="link" type="button" onClick={() => { setStep('email'); setCode(''); setError(null); }}>{t('Use a different email')}</button>
            </form>
          )}
          <button className="link" type="button" onClick={() => { setOpen(false); setStep('email'); setCode(''); setError(null); }}>{t('Cancel')}</button>
        </div>
      )}
    </div>
  );
}
