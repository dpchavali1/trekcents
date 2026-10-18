import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { getAuthMethods, googleStartUrl, startEmail, verifyEmail, type ApiError } from '../auth/api';
import { lastUsedMethod, rememberMethod } from '../auth/lastUsed';
import { useSession } from '../auth/session';
import { pendingInvite } from '../groups/api';
import { t, useLanguage } from '../i18n';
import { Icon } from '../components/Icon';

export function SignIn() {
  useLanguage();
  const { state, refresh } = useSession();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [error, setError] = useState<string | null>(params.get('error') ? t('Google sign-in did not complete. Try again.') : null);
  const [busy, setBusy] = useState(false);
  const [lastUsed] = useState(lastUsedMethod);
  const [emailAvailable, setEmailAvailable] = useState(true); // shown unless the server says otherwise
  useEffect(() => { getAuthMethods().then((m) => setEmailAvailable(m.email), () => {}); }, []);

  // A pending invite resumes after sign-in (email or the Google redirect, which lands back here).
  if (state.status === 'in') { const invite = pendingInvite(); return <Navigate to={invite ? `/join/${invite}` : '/'} replace />; }

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e) {
      const { status, code: errorCode } = (e as ApiError) ?? {};
      setError(errorCode === 'NOT_CONFIGURED' ? t('Email sign-in is unavailable. Continue with Google.')
        : status === 429 ? t('Too many tries. Wait a while and try again.')
        : !status || status >= 500 ? t('Could not sign in. Check your connection and try again.')
        : step === 'code' ? t('That code is not valid. Request a new one.') : t('Enter a valid email address.'));
    } finally { setBusy(false); }
  };
  const sendCode = (ev: FormEvent) => { ev.preventDefault(); void run(async () => { await startEmail(email); setStep('code'); }); };
  const submitCode = (ev: FormEvent) => { ev.preventDefault(); void run(async () => { await verifyEmail(email, code); rememberMethod('email'); await refresh(); }); };

  return (
    <div className="auth-layout">
      <section className="auth-intro stack">
        <span className="eyebrow">{t('Shared expenses, without the work.')}</span>
        <h1>{t('A clearer way to share the cost.')}</h1>
        <p>{t('Your groups, expenses, and balances are ready whenever you are.')}</p>
      </section>
      <section className="card stack auth-card">
        <span className="eyebrow">{t('Welcome back')}</span>
        <h2>{t('Sign in')}</h2>
        {error && <p role="alert" className="error">{error}</p>}
        {emailAvailable && <p>{t('Google and an emailed code are separate sign-ins. Each opens its own account. Use the same method you used before to see your groups.')}</p>}
        <section className="sign-option stack" aria-labelledby="signin-google">
          <h3 id="signin-google">{t('Sign in with Google')}{lastUsed === 'google' && <span className="chip">{t('Last used')}</span>}</h3>
          <a className="btn secondary full" href={googleStartUrl('/sign-in')} onClick={() => rememberMethod('google')}>{t('Continue with Google')} <Icon name="arrow-right" size={16} /></a>
        </section>
        {emailAvailable && (
          <section className="sign-option stack" aria-labelledby="signin-email">
            <h3 id="signin-email">{t('Sign in with an emailed code')}{lastUsed === 'email' && <span className="chip">{t('Last used')}</span>}</h3>
            {step === 'email' ? (
              <form className="stack full" onSubmit={sendCode}>
                <label className="field">{t('Email')}
                  <input type="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
                </label>
                <button className="btn secondary full" type="submit" disabled={busy}>{t('Email me a code')}</button>
              </form>
            ) : (
              <form className="stack full" onSubmit={submitCode}>
                <p>{t('We sent a 6-digit code to {0}. It works for 10 minutes.', [email])}</p>
                <label className="field">{t('6-digit code')}
                  <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
                </label>
                <button className="btn secondary full" type="submit" disabled={busy || code.length !== 6}>{t('Sign in')}</button>
                <button className="link" type="button" onClick={() => { setStep('email'); setCode(''); setError(null); }}>{t('Use a different email')}</button>
              </form>
            )}
          </section>
        )}
        <a className="link" href="/privacy">{t('Privacy policy')}</a>
      </section>
    </div>
  );
}
