import { useEffect, useState, type FormEvent } from 'react';
import { Navigate } from 'react-router';
import { getAuthMethods, startEmail, verifyEmail, type ApiError } from '../auth/api';
import { useSession } from '../auth/session';
import { inviteGroupName, pendingInvite } from '../groups/api';
import { MONISPLIT_COPY } from '../../../src/brand';
import { t, useLanguage } from '../i18n';

export function SignIn() {
  useLanguage();
  const { state, refresh } = useSession();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [emailAvailable, setEmailAvailable] = useState(true); // shown unless the server says otherwise
  useEffect(() => { getAuthMethods().then((m) => setEmailAvailable(m.email), () => {}); }, []);
  // Arriving from an invite: name the group instead of a generic greeting (design review DR-5).
  const [inviteName, setInviteName] = useState<string | null>(null);
  useEffect(() => {
    const invite = pendingInvite();
    if (!invite) return;
    let live = true;
    inviteGroupName(invite).then((name) => { if (live) setInviteName(name); }, () => {});
    return () => { live = false; };
  }, []);

  // A pending invite resumes after sign-in.
  if (state.status === 'in') { const invite = pendingInvite(); return <Navigate to={invite ? `/join/${invite}` : '/'} replace />; }

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e) {
      const { status, code: errorCode } = (e as ApiError) ?? {};
      setError(errorCode === 'NOT_CONFIGURED' ? t("Email sign-in isn't available right now. Try again later.")
        : status === 429 ? t('Too many tries. Wait a while and try again.')
        : !status || status >= 500 ? t('Could not sign in. Check your connection and try again.')
        : step === 'code' ? t('That code is not valid. Request a new one.') : t('Enter a valid email address.'));
    } finally { setBusy(false); }
  };
  const sendCode = (ev: FormEvent) => { ev.preventDefault(); void run(async () => { await startEmail(email); setStep('code'); }); };
  const submitCode = (ev: FormEvent) => { ev.preventDefault(); void run(async () => { await verifyEmail(email, code); await refresh(); }); };

  return (
    <div className="auth-layout">
      <section className="auth-intro stack">
        <span className="eyebrow">{t(MONISPLIT_COPY.promise)}</span>
        <h1>{t('A clearer way to share the cost.')}</h1>
        <p>{t('Your groups, expenses, and balances are ready whenever you are.')}</p>
      </section>
      <section className="card stack auth-card" aria-labelledby="signin-email">
        {/* Neutral: this page can't tell a first visit from a return, and the same email step creates an account. */}
        <span className="eyebrow">{inviteName ? t("You're joining {0}", [inviteName]) : t('Welcome')}</span>
        <h2 id="signin-email">{t('Sign in')}</h2>
        {error && <p role="alert" className="error">{error}</p>}
        {!emailAvailable ? (
          <p role="status">{t("Email sign-in isn't available right now. Try again later.")}</p>
        ) : step === 'email' ? (
          <form className="stack full" onSubmit={sendCode}>
            <p>{t("Enter your email and we'll send you a 6-digit code. No password needed.")}</p>
            <label className="field">{t('Email')}
              <input type="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <button className="btn full" type="submit" disabled={busy}>{t('Email me a code')}</button>
          </form>
        ) : (
          <form className="stack full" onSubmit={submitCode}>
            <p>{t('We sent a 6-digit code to {0}. It works for 10 minutes.', [email])}</p>
            <label className="field">{t('6-digit code')}
              <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
            </label>
            <button className="btn full" type="submit" disabled={busy || code.length !== 6}>{t('Sign in')}</button>
            <button className="link" type="button" onClick={() => { setStep('email'); setCode(''); setError(null); }}>{t('Use a different email')}</button>
          </form>
        )}
        <a className="link" href="/privacy">{t('Privacy policy')}</a>
        <a className="link" href="mailto:support@monisplit.com">{t('Contact us')}</a>
      </section>
    </div>
  );
}
