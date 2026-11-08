import { useCallback, useEffect, useRef, useState } from 'react';
import { formatMoney } from '../../../src/domain/money';
import { cancelRequest, claimOwnership, confirmPaymentAsOwner, listRequests, needsMyVote, ownerConfirmable, rememberVotes, respondToRequest, type RequestList, type RequestView } from '../groups/membership';
import { t } from '../i18n';
import { reviewLines } from '../../../src/domain/requestReview';
import { settleHeldReceipts } from '../receipts/upload';
import type { ApiError } from '../auth/api';
import { serverMessage } from './ExpenseDialog';

const STATUS: Record<string, string> = { pending: 'Waiting', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled', expired: 'Expired', stale: 'No longer applies' };

export function describe(r: RequestView, nameOf: (uid: string) => string, currency = 'USD'): string {
  const p = r.payload;
  switch (r.kind) {
    case 'REMOVAL': {
      const who = (p.participantId && p.names?.[p.participantId]) || nameOf(r.subjectId);
      const money = formatMoney(Math.abs(p.balanceMinor ?? 0), p.currencyCode ?? currency);
      const how = p.method === 'TRANSFER' ? t('transferred to others') : p.method === 'WRITE_OFF' ? t('written off') : t('settled up');
      return p.mode === 'leave' ? t('{0} wants to leave. Balance {1} {2}.', [who, money, how]) : t('Remove {0}. Balance {1} {2}.', [who, money, how]);
    }
    case 'OWNER_TRANSFER': return t('Make {0} the owner.', [p.successorName ?? nameOf(r.subjectId)]);
    case 'OWNER_TAKEOVER': return t('{0} asks to become the owner.', [p.successorName ?? nameOf(r.subjectId)]);
    case 'EXPENSE_DELETE': return t('Delete expense: {0} ({1}).', [p.summary?.description ?? '', p.summary ? formatMoney(p.summary.amountMinor, p.currencyCode ?? currency) : '']);
    case 'PARTICIPANT_CHANGE': return t('Change when {0} shares costs.', [p.summary?.description ?? '']);
    case 'EXPENSE_CREATE': {
      const pay = p.review?.payment;
      if (pay) return t('Confirm payment: {0} paid {1} {2} on {3}.', [pay.senderName ?? '?', pay.receiverName ?? '?', formatMoney(pay.amountMinor, pay.currencyCode), pay.expenseDate]);
      return t('Confirm payment: {0} ({1}).', [p.summary?.description ?? '', p.summary ? formatMoney(p.summary.amountMinor, p.currencyCode ?? currency) : '']);
    }
    case 'EXPENSE_RESTORE': return t('Restore expense: {0} ({1}).', [p.summary?.description ?? '', p.summary ? formatMoney(p.summary.amountMinor, p.currencyCode ?? currency) : '']);
    default: return t('Change expense: {0} ({1}).', [p.summary?.description ?? '', p.summary ? formatMoney(p.summary.amountMinor, p.currencyCode ?? currency) : '']);
  }
}

function Review({ r, currency }: { r: RequestView; currency: string }) {
  const lines = reviewLines(r.payload.review, r.kind === 'EXPENSE_DELETE', r.payload.currencyCode ?? currency, t, formatMoney);
  return lines.length ? <ul className="list review">{lines.map((l, i) => <li key={i}>{l}</li>)}</ul> : null;
}

/** Requests inbox stays current while the group is visible, including requests filed by another client. */
export function Requests({ groupId, uid, myParticipantId = null, currency, nameOf, isOwner, refreshKey, onChanged, onLoaded, onVotes }: {
  groupId: string; uid: string; myParticipantId?: string | null; currency: string; nameOf: (uid: string) => string; isOwner: boolean; refreshKey?: number; onChanged: () => void; onLoaded?: (l: RequestList) => void; onVotes?: (waiting: number) => void;
}) {
  const [list, setList] = useState<RequestList | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The owner-confirm row whose button was clicked once and now asks "Yes, confirm".
  const [armed, setArmed] = useState<string | null>(null);
  const loadNumber = useRef(0);
  const load = useCallback(async () => {
    const number = ++loadNumber.current;
    try { const l = await listRequests(groupId); if (number !== loadNumber.current) return; if (!Array.isArray(l?.requests)) throw new Error('bad shape'); setList(l); settleHeldReceipts(groupId, l.requests); const waiting = needsMyVote(l.requests, uid).length; rememberVotes(groupId, waiting); onVotes?.(waiting); onLoaded?.(l); } catch { if (number === loadNumber.current) setList(null); }
  }, [groupId, uid]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let live = true;
    const refresh = () => { if (live && document.visibilityState === 'visible') void load(); };
    refresh();
    const timer = setInterval(refresh, 10_000);
    addEventListener('focus', refresh); addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      live = false; loadNumber.current++; clearInterval(timer);
      removeEventListener('focus', refresh); removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [load, refreshKey]);

  async function act<T>(fn: () => Promise<T>, done: string | ((v: T) => string)) {
    if (busy) return;
    setBusy(true); setError(null); setNotice(null); setArmed(null);
    try { const v = await fn(); setNotice(typeof done === 'function' ? done(v) : done); onChanged(); } catch (e) {
      // Answered, cancelled, expired or stale: not an error, just nothing left to do. The list below reloads.
      if ((e as ApiError | null)?.code === 'REQUEST_CLOSED') { setNotice(t('That request is no longer active.')); onChanged(); } else setError(serverMessage(e));
    } finally { setBusy(false); await load(); }
  }
  if (!list) return null;
  const mine = needsMyVote(list.requests, uid);
  const started = list.requests.filter((r) => r.status === 'pending' && r.requestedBy === uid);
  const forOwner = isOwner ? ownerConfirmable(list.requests, uid, myParticipantId, Date.now()) : [];
  const others = list.requests.filter((r) => r.status === 'pending' && !mine.includes(r) && !forOwner.includes(r) && r.requestedBy !== uid);
  const closed = list.requests.filter((r) => r.status !== 'pending').slice(0, 5);
  const votesLine = (r: RequestView) => t('{0} of {1} approved', [r.votes.filter((v) => v.vote === 'approve').length, r.votes.length]);

  return (
    <section className="stack" id="requests" tabIndex={-1} aria-labelledby="requests-title">
      <h3 id="requests-title">{t('Requests')}{mine.length > 0 && <> <span className="badge" aria-label={t('{0} waiting for your vote', [mine.length])}>{mine.length}</span></>}</h3>
      {list.requests.length === 0 && <p>{t('No requests.')}</p>}
      {mine.length > 0 && <ul className="list" aria-label={t('Waiting for your vote')}>{mine.map((r) => (
        <li key={r.requestId}>{describe(r, nameOf, currency)}<Review r={r} currency={currency} />{' '}
          <button type="button" className="btn" disabled={busy} aria-label={t('Approve: {0}', [describe(r, nameOf, currency)])} onClick={() => void act(() => respondToRequest(r.requestId, true), t('Approved.'))}>{t('Approve')}</button>{' '}
          <button type="button" className="btn secondary" disabled={busy} aria-label={t('Reject: {0}', [describe(r, nameOf, currency)])} onClick={() => void act(() => respondToRequest(r.requestId, false), t('Rejected.'))}>{t('Reject')}</button>
        </li>))}</ul>}
      {started.length > 0 && <ul className="list" aria-label={t('Your requests')}>{started.map((r) => (
        <li key={r.requestId}>{describe(r, nameOf, currency)} · {votesLine(r)}<Review r={r} currency={currency} />{' '}
          <button type="button" className="btn secondary" disabled={busy} aria-label={t('Cancel request: {0}', [describe(r, nameOf, currency)])} onClick={() => void act(() => cancelRequest(r.requestId), t('Request cancelled.'))}>{t('Cancel request')}</button>
        </li>))}</ul>}
      {forOwner.length > 0 && <ul className="list" aria-label={t('Payments you can confirm as the owner')}>{forOwner.map((r) => {
        const pay = r.payload.review!.payment!;
        const to = pay.receiverName ?? '?';
        return <li key={r.requestId}>{describe(r, nameOf, currency)}{' '}
          {armed === r.requestId
            ? <>{t('Confirm that {1} received {2} from {0}? It counts in balances, and {1} is told you confirmed it.', [pay.senderName ?? '?', to, formatMoney(pay.amountMinor, pay.currencyCode)])}{' '}
              <button type="button" className="btn" disabled={busy} onClick={() => void act(() => confirmPaymentAsOwner(r.requestId),
                (v) => (v?.status === 'approved' ? t('Confirmed for {0}.', [to]) : t('That payment was not recorded: the group changed since it was sent. Balances are unchanged.')))}>{t('Yes, confirm')}</button>{' '}
              <button type="button" className="btn secondary" disabled={busy} onClick={() => setArmed(null)}>{t('Cancel')}</button></>
            : <>{t("{0} hasn't answered in 2 days. As the owner you can confirm it for them.", [to])}{' '}
              <button type="button" className="btn secondary" disabled={busy} onClick={() => setArmed(r.requestId)}>{t('Confirm for {0}', [to])}</button></>}
        </li>;
      })}</ul>}
      {others.length > 0 && <ul className="list">{others.map((r) => <li key={r.requestId}>{describe(r, nameOf, currency)} · {votesLine(r)}<Review r={r} currency={currency} /></li>)}</ul>}
      {closed.length > 0 && <details><summary>{t('Recent ({0})', [closed.length])}</summary>
        <ul className="list">{closed.map((r) => <li key={r.requestId}>{describe(r, nameOf, currency)} · {t(STATUS[r.status])}</li>)}</ul></details>}
      {!isOwner && <details><summary>{t('Owner not responding?')}</summary><p>{t('If the owner has been away for 14 days, you can take over this group.')}</p><button type="button" className="btn secondary" disabled={busy} onClick={() => void act(() => claimOwnership(groupId), t('You are now the owner.'))}>{t('Take over as owner')}</button></details>}
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
