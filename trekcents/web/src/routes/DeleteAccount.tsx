import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { ApiError } from '../auth/api';
import { useSession } from '../auth/session';
import { deleteAccount } from '../groups/membership';
import { t } from '../i18n';
import { serverMessage } from './ExpenseDialog';

const WORD = 'DELETE';

/** Account deletion: explains what is kept and erased, asks for a typed confirmation, then ends the session. */
export function DeleteAccount() {
  const { forget } = useSession();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ownerless, setOwnerless] = useState<{ groupId: string; name: string }[] | null>(null);

  async function confirm() {
    if (busy || text.trim() !== WORD) return;
    setBusy(true); setError(null);
    try { await deleteAccount(ownerless?.map((g) => g.groupId)); forget(); navigate('/'); }
    catch (e) {
      const b = (e as ApiError & { balanceMinor?: number })?.code;
      // The last owner of groups other people are in: nobody takes over automatically, so ask before going on.
      if (b === 'OWNERLESS_CONFIRMATION_REQUIRED' && (e as ApiError).groups) { setOwnerless((e as ApiError).groups!); return; }
      // Money still open: name the groups (the worker sends them) so the user knows where to settle.
      const unsettled = (e as ApiError).groups;
      setError(b !== 'BALANCE_NOT_ZERO' ? serverMessage(e)
        : unsettled?.length ? t('Nothing was deleted. You still owe or are owed money in: {0}. Settle up or leave those groups, then try again.', [unsettled.map((g) => g.name).join(', ')])
        : t('Nothing was deleted. You still owe or are owed money in a group. Settle up or leave your groups, then try again.'));
    } finally { setBusy(false); }
  }

  if (!open) return <button type="button" className="btn secondary danger" onClick={() => setOpen(true)}>{t('Delete my account')}</button>;
  return (
    <div className="stack full" role="group" aria-label={t('Delete my account')}>
      <h3>{t('Delete my account')}</h3>
      <p>{t('Erased: your sign-in, your phone link and your access to every group.')}</p>
      <p>{t('Kept: expenses you added stay in each group so everyone\'s balances stay correct. Your name on them is replaced with "Former member".')}</p>
      <p>{t('Balances must be zero. If you are the only owner of a group, make someone else owner first, or confirm it goes on with no owner.')}</p>
      <label className="field">{t('Type {0} to confirm', [WORD])}
        <input value={text} autoComplete="off" onChange={(e) => setText(e.target.value)} />
      </label>
      {ownerless && <p role="alert">{t("You're the only owner of {0}. Nobody takes over automatically. To keep an owner, cancel and use Make owner on that group's Members page first. If you delete anyway, the members keep the group and can still view, export and record repayments, but nobody can change its settings or approve new people.", [ownerless.map((g) => g.name).join(', ')])}</p>}
      {error && <p role="alert" className="error">{error}</p>}
      <div className="account-actions">
        <button type="button" className="btn danger" disabled={busy || text.trim() !== WORD} onClick={() => void confirm()}>{ownerless ? t('Delete anyway') : t('Delete account permanently')}</button>
        <button type="button" className="btn secondary" disabled={busy} onClick={() => { setOpen(false); setText(''); setError(null); setOwnerless(null); }}>{t('Cancel')}</button>
      </div>
    </div>
  );
}
