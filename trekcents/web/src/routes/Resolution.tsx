import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import type { ResolutionMethod } from '../../../src/domain/membershipCommands';
import { formatMoney } from '../../../src/domain/money';
import type { ApiError } from '../auth/api';
import { reasonMessage } from '../../../src/data/session';
import { deleteGroup, entriesFor, leaveGroup, previewMembership, proposeResolution, removeMember, transferOwnership, type MembershipPreview } from '../groups/membership';
import { dropFromGroupList } from '../groups/groupListMemory';
import { t } from '../i18n';
import { serverMessage } from './ExpenseDialog';

/** Someone the only owner can hand the group to: a signed-in member who has not left (the rule Members uses for "Make owner"). */
export interface Successor { uid: string; name: string }

/** Leave (self) or remove (owner) sheet: shows the balance, who it is with, and the three ways to clear it. */
export function Resolution({ groupId, targetUid, self, successors = [], onClose, onDone }: {
  groupId: string; targetUid: string; self: boolean; successors?: readonly Successor[]; onClose: () => void; onDone: (msg: string) => void;
}) {
  const [p, setP] = useState<MembershipPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [method, setMethod] = useState<ResolutionMethod>('SETTLE');
  const [recipients, setRecipients] = useState<string[]>([]);
  const [remainder, setRemainder] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [handing, setHanding] = useState(false);
  const [successor, setSuccessor] = useState<Successor | null>(null);
  const navigate = useNavigate();

  const load = useCallback(async () => {
    try { setP(await previewMembership(groupId, self ? undefined : targetUid)); } catch (e) { setError(serverMessage(e, true)); }
  }, [groupId, targetUid, self]);
  useEffect(() => { void load(); }, [load]);

  if (!p) return <div className="card stack" role="group" aria-label={t('Checking balance')}>{error ? <p role="alert" className="error">{error}</p> : <p aria-live="polite">{t('Loading…')}</p>}<button type="button" className="btn secondary" onClick={onClose}>{t('Cancel')}</button></div>;

  const money = (n: number) => formatMoney(Math.abs(n), p.currencyCode);
  const who = self ? t('You') : p.displayName;
  const must = p.blockers.includes('OWNER_MUST_TRANSFER');
  const pending = p.blockers.includes('PENDING_REQUESTS');
  const blocked = p.blockers.length > 0;
  const owing = p.blockers.includes('BALANCE_NOT_ZERO') && !pending;
  const chosen = recipients.filter((r) => p.candidates.some((c) => c.participantId === r));
  const { entries, remainderId } = entriesFor(p, method, chosen, remainder || undefined);
  const needRecipients = method === 'TRANSFER' && chosen.length === 0;

  async function run(fn: () => Promise<unknown>, done: string) {
    if (busy) return;
    setBusy(true); setError(null);
    try { await fn(); onDone(done); } catch (e) {
      if ((e as ApiError)?.code === 'CONFLICT') { setError(t('Balances changed while you were looking. Check the numbers and try again.')); await load(); } else setError(serverMessage(e));
    } finally { setBusy(false); }
  }
  const leaveNow = () => run(() => (self ? leaveGroup(groupId).then((r) => { dropFromGroupList(groupId); return r; }) : removeMember(groupId, targetUid)), self ? t('You left the group.') : t('{0} was removed.', [p.displayName]));
  const propose = () => run(() => proposeResolution({ groupId, targetUid, method, version: p.version, ...(method === 'TRANSFER' && { recipientParticipantIds: chosen, ...(remainderId && { remainderParticipantId: remainderId }) }) }),
    t('Sent for approval. Everyone affected will be asked.'));
  // Same call as Members' "Make owner": a request the other person accepts under Requests.
  const handOver = (to: Successor) => run(() => transferOwnership(groupId, to.uid), t('Sent to {0}. They become owner once they accept under Requests.', [to.name]));
  // The group is gone for everyone: go home and say so there (this page would only say the access was removed).
  const removeGroup = async () => {
    if (busy) return;
    setBusy(true); setError(null);
    try { await deleteGroup(groupId); dropFromGroupList(groupId); navigate('/', { replace: true, state: { notice: t('The group was deleted.') } }); }
    catch (e) { setError(serverMessage(e)); setBusy(false); }
  };

  return (
    <div className="card stack" role="group" aria-label={self ? t('Leave this group') : t('Remove {0}', [p.displayName])}>
      <h3>{self ? t('Leave this group') : t('Remove {0}', [p.displayName])}</h3>
      {p.balanceMinor === 0 ? <p>{t('{0} has no balance in this group.', [who])}</p>
        : <p>{p.balanceMinor > 0 ? t('{0} is owed {1}.', [who, money(p.balanceMinor)]) : t('{0} owes {1}.', [who, money(p.balanceMinor)])}</p>}
      {p.plan.length > 0 && <ul className="list" aria-label={t('Who it is with')}>{p.plan.map((x) => <li key={x.from + x.to}>{t('{0} pays {1} {2}', [x.fromName, x.toName, money(x.amountMinor)])}</li>)}</ul>}
      {blocked && <p>{self
        ? (p.blockers.length > 1 ? t("You can't leave yet. Do these first:") : t("You can't leave yet:"))
        : (p.blockers.length > 1 ? t("They can't be removed yet. Do these first:") : t("They can't be removed yet:"))}</p>}
      {p.blockers.includes('OWNER_NOT_REMOVABLE') && <p role="status">{t(reasonMessage('OWNER_NOT_REMOVABLE'))}</p>}
      {must && (p.canDeleteGroup ? (
        <div className="stack">
          <p role="status">{t("You're the only one in this group, so there is nobody to hand it to. You can delete the group, or invite someone and make them owner first.")}</p>
          {confirmDelete ? <>
            <p>{t("Delete this group and everything in it? This can't be undone.")}</p>
            <button type="button" className="btn danger" disabled={busy} onClick={() => void removeGroup()}>{t('Yes, delete group')}</button>
          </> : <button type="button" className="btn secondary danger" onClick={() => setConfirmDelete(true)}>{t('Delete group')}</button>}
        </div>
      ) : p.othersInGroup === 0
        ? <p role="status">{t('Nobody else is in this group now, so there is nobody to hand it to. Invite someone, make them owner, then leave.')}</p>
        : (
          <div className="stack">
            <p role="status">{t('You are the only owner. Make someone else the owner before you leave. They have to accept under Requests.')}</p>
            {self && successors.length > 0 && (handing ? (
              <fieldset className="stack">
                <legend>{t('Make someone else owner')}</legend>
                {successors.map((s) => (
                  <label key={s.uid}><input type="radio" name="successor" checked={successor?.uid === s.uid} onChange={() => setSuccessor(s)} /> {s.name}</label>
                ))}
                {successor && <p>{t('Make {0} the owner? They have to accept under Requests. You become an editor once they accept.', [successor.name])}</p>}
                <button type="button" className="btn" disabled={busy || !successor} onClick={() => successor && void handOver(successor)}>
                  {successor ? t('Hand over to {0}', [successor.name]) : t('Choose a person')}
                </button>
              </fieldset>
            ) : <button type="button" className="btn secondary" onClick={() => setHanding(true)}>{t('Make someone else owner')}</button>)}
          </div>
        ))}
      {pending && <p role="status">{t('A request about this person is still waiting for answers. Finish or cancel it first.')}
        {p.blockers.includes('BALANCE_NOT_ZERO') && <> {t('After that, the balance of {0} also has to be cleared.', [money(p.balanceMinor)])}</>}</p>}
      {p.blockers.includes('CHANGES_SAVED_COSTS') && <p role="status">{t(reasonMessage('CHANGES_SAVED_COSTS'))}</p>}
      {owing && (
        <fieldset className="stack">
          <legend>{t('How should the balance be cleared?')}</legend>
          {([['SETTLE', t('Settle up'), t('Record the payments above so the balance reaches zero.')],
            ['TRANSFER', t('Transfer to others'), t('Move the balance to people who stay.')],
            ['WRITE_OFF', t('Write off'), t('Forgive the balance. The records stay in history.')]] as const).map(([m, label, help]) => (
            <label key={m}><input type="radio" name="method" checked={method === m} onChange={() => setMethod(m)} /> {label}<br /><small>{help}</small></label>
          ))}
          {method === 'TRANSFER' && (
            <fieldset className="stack">
              <legend>{t('Who takes it over?')}</legend>
              {p.candidates.map((c) => (
                <label key={c.participantId}><input type="checkbox" checked={recipients.includes(c.participantId)}
                  onChange={(e) => setRecipients(e.target.checked ? [...recipients, c.participantId] : recipients.filter((r) => r !== c.participantId))} /> {c.displayName}</label>
              ))}
              {chosen.length > 1 && (
                <label className="field">{t('Who gets the leftover cent?')}
                  <select value={remainderId ?? ''} onChange={(e) => setRemainder(e.target.value)}>
                    {chosen.map((id) => <option key={id} value={id}>{p.candidates.find((c) => c.participantId === id)?.displayName}</option>)}
                  </select>
                </label>
              )}
            </fieldset>
          )}
          {entries.length > 0 && <ul className="list" aria-label={t('Entries that will be recorded')}>{entries.map((x) => <li key={x.from + x.to}>{t('{0} pays {1} {2}', [x.fromName, x.toName, money(x.amountMinor)])}</li>)}</ul>}
        </fieldset>
      )}
      {error && <p role="alert" className="error">{error}</p>}
      <div className="account-actions">
        {p.canLeaveNow && <button type="button" className="btn danger" disabled={busy} onClick={() => void leaveNow()}>{self ? t('Leave group') : t('Remove')}</button>}
        {owing && <button type="button" className="btn" disabled={busy || needRecipients} onClick={() => void propose()}>{self ? t('Ask to leave') : t('Ask to remove')}</button>}
        <button type="button" className="btn secondary" onClick={onClose}>{t('Cancel')}</button>
      </div>
    </div>
  );
}
