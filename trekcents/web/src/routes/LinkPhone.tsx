import { useState, type FormEvent } from 'react';
import { SessionUnavailable } from '../auth/Unavailable';
import { Link, Navigate } from 'react-router';
import { linkPhone, type ApiError } from '../auth/api';
import { useSession } from '../auth/session';
import { pendingInvite } from '../groups/api';
import { formatMoney } from '../../../src/domain/money';
import { t, useLanguage } from '../i18n';

export function LinkPhone() {
  useLanguage();
  const { state, refresh } = useSession();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  if (state.status === 'out') return <Navigate to="/sign-in" replace />;
  if (state.status === 'loading') return <p aria-live="polite">{t('Loading…')}</p>;
  if (state.status === 'unavailable') return <SessionUnavailable />;

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    setBusy(true); setError(null);
    try { await linkPhone(code); await refresh(); setDone(true); } catch (e) {
      const { status, code: c, balanceMinor, currencyCode } = e as ApiError;
      // Without the group's currency the amount is shown bare (two decimals) rather than with a guessed symbol.
      const amount = (minor: number) => currencyCode ? formatMoney(Math.abs(minor), currencyCode) : formatMoney(Math.abs(minor), 'USD').replace(/^USD /, '');
      setError(c === 'BALANCE_NOT_ZERO' ? (balanceMinor === undefined ? t('Settle your balance in the shared group first, then link again. Your code was not used.') : t('Settle the balance ({0}) in the shared group first, then link again. Your code was not used.', [amount(balanceMinor)]))
        : c === 'ALREADY_LINKED' ? t('This phone is already linked to a web account.')
        : status === 429 ? t('Too many tries. Wait a while and try again.')
        : t('That code has expired or was already used. Get a new one on your phone.'));
    } finally { setBusy(false); }
  };

  const invite = pendingInvite();
  if (done) return <section className="card stack"><p role="status">{t('Your phone is linked. Your groups are now here.')}</p>{invite ? <Link className="btn" to={`/join/${invite}`}>{t('Back to your invite')}</Link> : <Link className="btn" to="/">{t('Your groups')}</Link>}</section>;
  return (
    <form className="card stack full" onSubmit={submit}>
      <h1>{t('Link my phone')}</h1>
      <p>{t('On your phone, open Settings and choose "Use MoniSplit on the web" to get a code.')}</p>
      {error && <p role="alert" className="error">{error}</p>}
      <label className="field">{t('8-digit code from your phone')}
        <input inputMode="numeric" autoComplete="one-time-code" maxLength={8} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
      </label>
      <button className="btn" type="submit" disabled={busy || code.length !== 8}>{t('Link my phone')}</button>
    </form>
  );
}
