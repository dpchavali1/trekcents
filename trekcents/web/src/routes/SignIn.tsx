import { useState, type FormEvent } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { googleStartUrl, startEmail, verifyEmail, type ApiError } from '../auth/api';
import { useSession } from '../auth/session';
import { t, useLanguage } from '../i18n';

export function SignIn() {
  useLanguage();
  const { state, refresh } = useSession();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [error, setError] = useState<string | null>(params.get('error') ? t('Google sign-in did not complete. Try again.') : null);
  const [busy, setBusy] = useState(false);

  if (state.status === 'in') return <Navigate to="/" replace />;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e) {
      const status = (e as ApiError)?.status;
      setError(status === 429 ? t('Too many tries. Wait a while and try again.') : step === 'code' ? t('That code is not valid. Request a new one.') : t('Enter a valid email address.'));
    } finally { setBusy(false); }
  };
  const sendCode = (ev: FormEvent) => { ev.preventDefault(); void run(async () => { await startEmail(email); setStep('code'); }); };
  const submitCode = (ev: FormEvent) => { ev.preventDefault(); void run(async () => { await verifyEmail(email, code); await refresh(); }); };

  return (
    <section className="card stack">
      <h1>{t('Sign in')}</h1>
      {error && <p role="alert" className="error">{error}</p>}
      {step === 'email' ? (
        <form className="stack full" onSubmit={sendCode}>
          <label className="field">{t('Email')}
            <input type="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <button className="btn" type="submit" disabled={busy}>{t('Email me a code')}</button>
        </form>
      ) : (
        <form className="stack full" onSubmit={submitCode}>
          <p>{t('We sent a 6-digit code to {0}. It works for 10 minutes.', [email])}</p>
          <label className="field">{t('6-digit code')}
            <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          </label>
          <button className="btn" type="submit" disabled={busy || code.length !== 6}>{t('Sign in')}</button>
          <button className="link" type="button" onClick={() => { setStep('email'); setCode(''); setError(null); }}>{t('Use a different email')}</button>
        </form>
      )}
      <a className="btn secondary" href={googleStartUrl('/')}>{t('Continue with Google')}</a>
    </section>
  );
}
