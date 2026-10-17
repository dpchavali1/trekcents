import type { ExpenseDoc, Role } from '../../../src/domain/schema';
import { SessionUnavailable } from '../auth/Unavailable';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useParams } from 'react-router';
import { isSupportedShape, payerIds } from '../../../src/domain/allocate';
import { BUILT_IN_CATEGORIES, SETTLEMENT_CATEGORY } from '../../../src/domain/categories';
import { todayIn } from '../../../src/domain/dates';
import { involvedIds, type DatePeriod, type RowFlag } from '../../../src/domain/expenseFilter';
import { repaymentFields } from '../../../src/domain/repayment';
import type { Transfer } from '../../../src/domain/settle';
import { formatMoney } from '../../../src/domain/money';
import { useSession } from '../auth/session';
import { buildDashboard, filterExpenses, liveExpenses, NO_FILTERS, visibleRange, type Filters } from '../groups/dashboard';
import { myRole } from '../groups/api';
import { createExpense, deleteExpense, restoreExpense } from '../groups/mutations';
import { listRequests, requestExpenseChange } from '../groups/membership';
import { newId } from '../groups/api';
import { getStore } from '../groups/store';
import { RECEIPT_UPLOADED } from '../receipts/upload';
import { ExpenseDialog, awaitingMessage, serverMessage } from './ExpenseDialog';
import { Members } from './Members';
import { ExportPanel } from './ExportPanel';
import { PhotoViewer, ReceiptStatus } from '../receipts/ReceiptStatus';
import { roleLabel, t, useLanguage } from '../i18n';
import { isEnabled } from '../../../src/config/features';
import { useFeatures } from '../useFeatures';
import { useOnline } from '../components/useOnline';
import { RecurringPanel } from './RecurringPanel';
import { entryFromTemplate } from '../../../src/features/recurring/recurringModel';
import { occurrenceExpenseId } from '../../../src/domain/recurrence';
import type { RecurringDoc } from '../../../src/domain/schema';
import { SplitwiseImportPanel } from './SplitwiseImportPanel';
import { SettlementRequests, useSettlementRequests } from './SettlementRequests';
import { sendSettlementRequest } from '../groups/settlementRequests';

const POLL_MS = 5_000;
const MAX_BACKOFF_MS = 60_000;
const NOTICE_MS = 7_000;
export const VIEWPORT = 480;
export const NARROW_MAX_WIDTH = 520; // keep in step with the `.vrow` layout in styles.css
/** Row heights in rem, so larger text makes rows taller. Narrow rows stack the title block above the amount and actions. */
export const ROW_REM = 7;
export const NARROW_ROW_REM = 14;
export const rowHeightPx = (narrow: boolean, rootPx: number) => Math.ceil((narrow ? NARROW_ROW_REM : ROW_REM) * rootPx);

/** The fixed row height the virtual list needs, following the viewport width and the text-size setting. */
function useRowHeight() {
  const read = () => {
    const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    return rowHeightPx(window.innerWidth <= NARROW_MAX_WIDTH, rootPx);
  };
  const [h, setH] = useState(read);
  useEffect(() => {
    const update = () => setH(read());
    window.addEventListener('resize', update);
    const mo = new MutationObserver(update); // the text-size buttons set the root font size
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
    update();
    return () => { window.removeEventListener('resize', update); mo.disconnect(); };
  }, []);
  return h;
}

/** One timer per page: 5 s while visible, paused while hidden, immediate on focus/online, jittered backoff on failure. */
function usePolling(sync: () => Promise<void>, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined, failures = 0, stopped = false;
    const schedule = () => {
      if (stopped) return;
      const base = failures ? Math.min(MAX_BACKOFF_MS, POLL_MS * 2 ** failures) : POLL_MS;
      timer = setTimeout(() => void tick(), base * (0.8 + Math.random() * 0.4));
    };
    const tick = async () => {
      clearTimeout(timer);
      if (document.visibilityState === 'visible') {
        try { await sync(); failures = 0; } catch { failures += 1; }
      }
      schedule();
    };
    const now = () => void tick();
    void tick();
    addEventListener('focus', now); addEventListener('online', now); addEventListener(RECEIPT_UPLOADED, now); document.addEventListener('visibilitychange', now);
    return () => {
      stopped = true; clearTimeout(timer);
      removeEventListener('focus', now); removeEventListener('online', now); removeEventListener(RECEIPT_UPLOADED, now); document.removeEventListener('visibilitychange', now);
    };
  }, [sync, enabled]);
}

export function Group() {
  useLanguage();
  const { groupId = '' } = useParams();
  const { state } = useSession();
  const uid = state.status === 'in' ? state.session.uid : null;
  if (state.status === 'loading') return <p aria-live="polite">{t('Loading…')}</p>;
  if (state.status === 'unavailable') return <SessionUnavailable />;
  if (!uid) {
    return (
      <section className="card stack">
        <p>{t('Sign in to see this group.')}</p>
        <Link className="btn" to="/sign-in">{t('Sign in')}</Link>
      </section>
    );
  }
  return <GroupView key={`${uid}:${groupId}`} uid={uid} groupId={groupId} />;
}

function GroupView({ uid, groupId }: { uid: string; groupId: string }) {
  const store = useMemo(() => getStore(uid, groupId), [uid, groupId]);
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const sync = useCallback(() => store.sync(), [store]);
  usePolling(sync, snap.status !== 'REVOKED');
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [scrollTop, setScrollTop] = useState(0);
  const [role, setRole] = useState<Role | null>(null);
  const [editing, setEditing] = useState<ExpenseDoc | 'new' | null>(null);
  const [viewing, setViewing] = useState<ExpenseDoc | null>(null);
  const [occurrence, setOccurrence] = useState<{ doc: RecurringDoc; date: string } | null>(null);
  // One status message for the whole page, shown under the header (the failing action keeps its own role="alert").
  const [notice, setNoticeRaw] = useState<string | null>(null);
  const [noticeWarn, setNoticeWarn] = useState(false);
  const setNotice = useCallback((m: string | null, warn = false) => { setNoticeRaw(m); setNoticeWarn(warn); }, []);
  const noticeRef = useRef<HTMLDivElement>(null);
  const [votesWaiting, setVotesWaiting] = useState(0);
  const [hasInvite, setHasInvite] = useState(false);
  const online = useOnline();
  // Time of the last complete load, shown instead of a flashing "Refreshing…".
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  useEffect(() => { if (snap.status === 'COMPLETE') setUpdatedAt(new Date()); }, [snap]);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const canWrite = role === 'owner' || role === 'editor';
  // "Mark as paid": the suggested payment awaiting confirmation. One operation id per attempt, so a retry is not a second payment.
  const [repaying, setRepaying] = useState<{ transfer: Transfer; operationId: string; expenseId: string; at: number; date: string } | null>(null);
  const [repayBusy, setRepayBusy] = useState(false);
  const [repayError, setRepayError] = useState<string | null>(null);
  // Settlement requests (behind settlementRequests): reminders only; acting opens the repayment confirmation below.
  useFeatures();
  const settlementOn = isEnabled('settlementRequests');
  const reqs = useSettlementRequests(groupId, settlementOn);
  const requestOps = useRef(new Map<string, string>());
  const askForPayment = async (x: Transfer, currency: string, who: string) => {
    const key = `${x.fromParticipantId}|${x.toParticipantId}|${x.amountMinor}`;
    const operationId = requestOps.current.get(key) ?? newId();
    requestOps.current.set(key, operationId);
    setNotice(null);
    try {
      await sendSettlementRequest(operationId, { groupId, fromParticipantId: x.fromParticipantId, toParticipantId: x.toParticipantId, amountMinor: x.amountMinor, currencyCode: currency });
      setNotice(t('Request sent to {0}. It is only a reminder: balances change when a payment is recorded.', [who]));
      void reqs.reload();
    } catch (e) { setNotice(t("Couldn't send the request to {0}. {1}", [who, serverMessage(e)]), true); }
  };
  const [deletingPayment, setDeletingPayment] = useState<ExpenseDoc | null>(null);
  // Another client may promote or demote this account, which sync does not report: re-read the role on a timer and when the tab returns.
  useEffect(() => {
    const load = () => { if (!document.hidden) void myRole(groupId).then(setRole, () => undefined); };
    load();
    const timer = setInterval(load, 20_000);
    document.addEventListener('visibilitychange', load);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', load); };
  }, [groupId]);
  // Requests the server filed instead of saving (a payment the receiver has to confirm). Nothing is recorded until they resolve.
  const [awaiting, setAwaiting] = useState<string[]>([]);
  // Settle-up reminder (decision 8): the browser's share sheet, or the clipboard where there is none. Nothing is sent by MoniSplit.
  const remind = async (text: string) => {
    setNotice(null);
    if (typeof navigator.share === 'function') {
      try { await navigator.share({ text }); } catch { /* closed by the user */ }
      return;
    }
    try { await navigator.clipboard.writeText(text); setNotice(t('Reminder copied. Paste it into a message.')); }
    catch { setNotice(t('Could not copy the reminder.'), true); }
  };
  const finish = (msg: string, requestId?: string) => {
    setEditing(null); setNotice(msg, !!requestId); void store.sync().catch(() => undefined);
    if (requestId) setAwaiting((a) => a.includes(requestId) ? a : [...a, requestId]);
  };
  useEffect(() => {
    if (awaiting.length === 0) return;
    let live = true;
    const check = async () => {
      try {
        const { requests } = await listRequests(groupId);
        const done = awaiting.map((id) => requests.find((r) => r.requestId === id)).filter((r) => !r || r.status !== 'pending');
        if (!live || done.length === 0) return;
        const gone = new Set(awaiting.filter((id) => { const r = requests.find((x) => x.requestId === id); return !r || r.status !== 'pending'; }));
        setAwaiting((a) => a.filter((id) => !gone.has(id)));
        const last = done[done.length - 1];
        setNotice(last?.status === 'approved' ? t('Confirmed. Balances are updated.') : last?.status === 'rejected' ? t('The payment was declined. Nothing was recorded.') : t('That request is no longer active.'), last?.status !== 'approved');
        void store.sync().catch(() => undefined);
      } catch { /* try again next tick */ }
    };
    const timer = setInterval(() => void check(), 10_000);
    return () => { live = false; clearInterval(timer); };
  }, [awaiting, groupId, store, setNotice]);
  // Good messages clear themselves; warnings stay until dismissed. A new message is brought into view.
  useEffect(() => {
    if (!notice) return;
    noticeRef.current?.scrollIntoView?.({ block: 'nearest' });
    if (noticeWarn) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice, noticeWarn, setNotice]);
  const restore = async (e: ExpenseDoc) => {
    setRestoreError(null);
    try { await restoreExpense(newId(), groupId, e.expenseId, e.revision); finish(t('Restored')); } catch (err) {
      const { code, requestId } = (err ?? {}) as { code?: string; requestId?: string };
      if (code === 'APPROVAL_REQUIRED' && requestId) finish(awaitingMessage(e.categoryId === SETTLEMENT_CATEGORY ? names.get(e.explicitParticipantIds?.[0] ?? '') : undefined), requestId);
      else setRestoreError(serverMessage(err));
    }
  };

  const recordPayment = async (currency: string, name: (id: string) => string, money: (n: number) => string) => {
    if (!repaying) return;
    const { transfer: x, operationId, expenseId, at, date } = repaying;
    setRepayBusy(true); setRepayError(null);
    try {
      await createExpense(operationId, groupId, {
        groupId, expenseId, ...repaymentFields({ from: x.fromParticipantId, to: x.toParticipantId, amountMinor: x.amountMinor, currencyCode: currency, date, note: t('Repayment'), now: at }),
      } as never);
      setRepaying(null);
      void reqs.reload(); // the server closes a request this payment covers
      finish(t('Recorded: {0} paid {1} {2}.', [name(x.fromParticipantId), name(x.toParticipantId), money(x.amountMinor)]));
    } catch (e) {
      const { code, requestId } = (e ?? {}) as { code?: string; requestId?: string };
      // Not saved: the receiver has to confirm. Close the sheet (a second press would only find the same request).
      if (code === 'APPROVAL_REQUIRED' && requestId) { setRepaying(null); finish(awaitingMessage(name(x.toParticipantId)), requestId); }
      else setRepayError(serverMessage(e));
    } finally { setRepayBusy(false); }
  };
  const removePayment = async () => {
    if (!deletingPayment) return;
    setRepayBusy(true); setRepayError(null);
    try {
      await deleteExpense(newId(), groupId, deletingPayment.expenseId, deletingPayment.revision);
      setDeletingPayment(null);
      finish(t('Deleted'));
    } catch (e) {
      if ((e as { code?: string })?.code === 'APPROVAL_REQUIRED') {
        try {
          const sent = await requestExpenseChange(groupId, 'delete', deletingPayment.expenseId, deletingPayment.revision) as { requestId?: string } | null;
          const to = names.get(deletingPayment.explicitParticipantIds?.[0] ?? '');
          setDeletingPayment(null); finish(to ? t('Waiting for {0} to confirm removing this payment.', [to]) : t('Sent for approval. Everyone affected will be asked.'), sent?.requestId);
        }
        catch (e2) { setRepayError(serverMessage(e2)); }
      } else setRepayError(serverMessage(e));
    } finally { setRepayBusy(false); }
  };

  const dash = useMemo(() => buildDashboard(snap, uid), [snap, uid]);
  const names = useMemo(() => new Map(snap.participants.map((p) => [p.participantId, p.displayName])), [snap.participants]);
  const rowHeight = useRowHeight();
  const left = useMemo(() => new Set(snap.participants.filter((p) => p.leftDate).map((p) => p.participantId)), [snap.participants]);
  const rows = useMemo(() => {
    const today = snap.group ? todayIn(snap.group.accountingTimeZone) : undefined; // null while loading
    return filterExpenses(liveExpenses(snap), filters, (e) => ({
      label: e.categoryId === SETTLEMENT_CATEGORY ? t('{0} paid {1}', [names.get(e.payerParticipantId) ?? '', names.get(e.explicitParticipantIds?.[0] ?? '') ?? '']) : '',
      today,
      groupCurrencyCode: snap.group?.groupCurrencyCode,
      involved: filters.involvesId && snap.group ? involvedIds(e as never, snap.participants, snap.group.accountingStartDate) : undefined,
      hasReceipt: !!e.receiptId,
    }));
  }, [snap, filters, names]);
  const usedCurrencies = useMemo(() => [...new Set(liveExpenses(snap).map((e) => e.originalCurrencyCode).filter(Boolean))].sort(), [snap]);
  const catLabels = useMemo(() => {
    const m = new Map<string, string>(BUILT_IN_CATEGORIES.map((c) => [c.id, c.label]));
    for (const c of snap.categories) m.set(c.categoryId, c.label);
    m.set(SETTLEMENT_CATEGORY, t('Payment'));
    return m;
  }, [snap.categories]);

  if (snap.status === 'REVOKED') {
    return <section className="card stack"><p role="alert">{t('Your access to this group was removed.')}</p><Link className="btn" to="/">{t('Back to groups')}</Link></section>;
  }
  const g = snap.group;
  if (!g && snap.status === 'ERROR') return <section className="card stack">
    <p role="alert">{t('Something went wrong. Please try again.')}</p>
    <button type="button" className="btn" onClick={() => void sync().catch(() => undefined)}>{t('Try again')}</button>
    <Link className="back-link" to="/">{t('Back to groups')}</Link>
  </section>;
  if (!g) return <p aria-live="polite">{t('Loading…')}</p>;
  const money = (n: number) => formatMoney(n, g.groupCurrencyCode);
  // The search box is always visible, so only the other filters count toward "Filters (n)".
  const extraFilters = (Object.keys(filters) as (keyof Filters)[]).filter((k) => k !== 'text' && filters[k]).length;
  const anyFilter = extraFilters > 0 || !!filters.text;
  const clearFilters = () => { setFilters(NO_FILTERS); setScrollTop(0); };
  const personName = (id: string) => names.get(id) ?? '';
  const periodLabels: Record<string, string> = { last7: t('Last 7 days'), thisMonth: t('This month'), lastMonth: t('Last month') };
  const chipLabel: Record<keyof Filters, (v: string) => string> = {
    text: (v) => t('Search: {0}', [v]), categoryId: (v) => `${t('Category')}: ${catLabels.get(v) ?? v}`, payerId: (v) => `${t('Paid by')}: ${personName(v)}`,
    involvesId: (v) => `${t('With')}: ${personName(v)}`, period: (v) => `${t('When')}: ${periodLabels[v] ?? v}`, flag: () => `${t('Show')}: ${t('With receipt')}`,
    dateFrom: (v) => `${t('From date')}: ${v}`, dateTo: (v) => `${t('To date')}: ${v}`, minAmount: (v) => `${t('Minimum amount')}: ${v}`,
    maxAmount: (v) => `${t('Maximum amount')}: ${v}`, currency: (v) => `${t('Currency')}: ${v}`,
  };
  const activeChips = (Object.keys(filters) as (keyof Filters)[]).filter((k) => filters[k]).map((k) => ({ key: k, label: chipLabel[k]?.(String(filters[k])) ?? String(filters[k]) }));
  const hasExpenses = liveExpenses(snap).length > 0;
  const range = visibleRange(rows.length, scrollTop, VIEWPORT, rowHeight);
  const youId = dash && dash !== 'ERROR' ? dash.you?.participantId : undefined;
  const involvesYou = (x: Transfer) => !!youId && (x.fromParticipantId === youId || x.toParticipantId === youId);
  const sameTransfer = (a: Transfer | undefined, b: Transfer) => !!a && a.fromParticipantId === b.fromParticipantId && a.toParticipantId === b.toParticipantId && a.amountMinor === b.amountMinor;
  const startRepay = (x: Transfer, tz: string) => { setNotice(null); setRepayError(null); setRepaying({ transfer: x, operationId: newId(), expenseId: newId(), at: Date.now(), date: todayIn(tz) }); };
  // The "Mark as paid" confirmation sits under its row (or under the list when it came from a payment request).
  const repayCard = repaying && (
    <div className="card stack" role="group" aria-label={t('Record this payment?')}>
      <p>{t('Record that {0} paid {1} {2}? This updates everyone\'s balances.', [names.get(repaying.transfer.fromParticipantId) ?? '', names.get(repaying.transfer.toParticipantId) ?? '', money(repaying.transfer.amountMinor)])}</p>
      {repayError && <p role="alert" className="error">{repayError}</p>}
      <div className="account-actions">
        <button type="button" className="btn" autoFocus disabled={repayBusy} onClick={() => void recordPayment(g.groupCurrencyCode, (id) => names.get(id) ?? '', money)}>{t('Record payment')}</button>
        <button type="button" className="btn secondary" disabled={repayBusy} onClick={() => { setRepaying(null); setRepayError(null); }}>{t('Cancel')}</button>
      </div>
    </div>
  );

  return (
    <div className="stack full">
      <section className="card stack full group-overview">
        <Link className="back-link" to="/">← {t('Back to groups')}</Link>
        <span className="eyebrow">{t('Group overview')}</span>
        <h1>{g.name}</h1>
        <div className="group-meta">
          {role && <span className="chip">{t('Your role: {0}', [roleLabel(role)])}</span>}
          {(updatedAt || !online || snap.status === 'OFFLINE_STALE') && (
            <span className="sync-line">
              {(!online || snap.status === 'OFFLINE_STALE') && <><span className="chip warn"><span aria-hidden="true">!</span> {t('Offline')}</span>{' '}</>}
              {updatedAt && <small>{t('Updated {0}', [updatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })])}</small>}
            </span>
          )}
        </div>
        {role === 'viewer' && <p>{t('View only: you can see this group but not change it.')}</p>}
        {role === null && <span className="skeleton group-primary-action" role="status" aria-label={t('Checking your access…')} />}
        {canWrite && <button type="button" className="btn group-primary-action" onClick={() => { setNotice(null); setEditing('new'); }}>{t('Add expense')} <span aria-hidden="true">＋</span></button>}
        {/* One region under the header: save/remind results, sync state and the pending-votes banner. */}
        <div className="status-region full">
          {notice && (
            <div ref={noticeRef} className={`notice row ${noticeWarn ? 'warn' : 'good'}`} role="status">
              <span aria-hidden="true">{noticeWarn ? '!' : '✓'}</span>
              <p>{notice}</p>
              <button type="button" className="notice-close" aria-label={t('Dismiss message')} onClick={() => setNotice(null)}><span aria-hidden="true">×</span></button>
            </div>
          )}
          {snap.status === 'PARTIAL' && <div className="notice row" role="status"><span aria-hidden="true">i</span><p>{t('Loading all expenses… totals appear when everything has loaded.')}</p></div>}
          {snap.status === 'OFFLINE_STALE' && <div className="notice row warn" role="status"><span aria-hidden="true">!</span><p>{t('Could not refresh. Showing what was last loaded.')}</p></div>}
          {dash === 'ERROR' && (() => {
            const newer = liveExpenses(snap).some((e) => !isSupportedShape(e));
            return (
              <div className="notice row bad" role="alert">
                <span aria-hidden="true">✕</span>
                <p>{newer ? t('This group has an expense from a newer version of MoniSplit. Reload the page to see its balances.') : t('Could not work out the totals for this group.')}</p>
                {newer && <button type="button" className="btn secondary" onClick={() => window.location.reload()}>{t('Reload page')}</button>}
              </div>
            );
          })()}
          {dash && dash !== 'ERROR' && votesWaiting > 0 && (
            <div className="notice row warn" role="note">
              <span aria-hidden="true">!</span>
              <p>{votesWaiting === 1 ? t('1 request waiting for your vote') : t('{0} requests waiting for your vote', [votesWaiting])}</p>
              <button type="button" className="btn secondary" onClick={() => { const el = document.getElementById('requests'); el?.scrollIntoView?.({ block: 'start' }); el?.focus({ preventScroll: true }); }}>{t('Review requests')}</button>
            </div>
          )}
        </div>
        {dash && dash !== 'ERROR' && (
          <>
            <div className="balance-wrap full">
              {dash.you ? (() => {
                const bal = dash.you.balanceMinor;
                const tone = bal > 0 ? 'owed' : bal < 0 ? 'owes' : 'even';
                return (
                  <div className={`balance-hero ${tone}`}>
                    <span className="hero-label">{t('Your position')}</span>
                    <strong className="hero-amount"><span aria-hidden="true">{bal > 0 ? '↑' : bal < 0 ? '↓' : '✓'}</span> {bal > 0 ? t('You get back {0}', [money(bal)]) : bal < 0 ? t('You owe {0}', [money(-bal)]) : t('You are settled up')}</strong>
                  </div>
                );
              })() : <div className="notice" role="note"><span className="hero-label">{t('Your position')}</span><p>{t('Your account is not linked to a person in this group, so no balance is shown.')}</p></div>}
              <div className="summary-tile"><span>{t('Group total')}</span><strong>{money(dash.totalMinor)}</strong></div>
            </div>
            {settlementOn && (
              <SettlementRequests state={reqs} groupId={groupId} currency={g.groupCurrencyCode} canWrite={canWrite} names={names} money={money}
                onAct={(x) => startRepay(x, g.accountingTimeZone)} onNotice={setNotice} />
            )}
            <h2>{t('Settle up')}</h2>
            <p className="hint">{t('MoniSplit does not move money. Pay outside the app, then record it here.')}</p>
            {dash.transfers.length === 0 ? <p>{t('Everyone is settled up.')}</p> : (
              <ul className="list settle-list">{[...dash.transfers].sort((a, b) => Number(involvesYou(b)) - Number(involvesYou(a))).map((x) => {
                const from = names.get(x.fromParticipantId) ?? '', to = names.get(x.toParticipantId) ?? '';
                const label = t('{0} pays {1} {2}', [from, to, money(x.amountMinor)]);
                const mine = involvesYou(x);
                const reminder = x.fromParticipantId !== dash.you?.participantId && (
                  <button type="button" className="btn secondary" aria-label={t('Send a reminder to {0}', [from])} onClick={() => void remind(t("Hi {0}, MoniSplit shows you owe {1} {2} for “{3}”. Once it's paid, it can be marked as paid in the app.", [from, to, money(x.amountMinor), g.name]))}>{t('Remind')}</button>
                );
                const request = settlementOn && canWrite && x.toParticipantId === dash.you?.participantId && (
                  <button type="button" className="btn secondary" aria-label={t('Request payment from {0}', [from])} onClick={() => void askForPayment(x, g.groupCurrencyCode, from)}>{t('Request payment')}</button>
                );
                // One primary action per row; the rest sit under "More".
                const primary = canWrite
                  ? <button type="button" className="btn secondary" aria-label={t('Mark as paid: {0}', [label])} onClick={() => startRepay(x, g.accountingTimeZone)}>{t('Mark as paid')}</button>
                  : reminder;
                const extras = canWrite ? [request, reminder].filter(Boolean) : [];
                return (
                  <li key={x.fromParticipantId + x.toParticipantId} className={`settle-row${mine ? ' mine' : ''}`}>
                    <div className="settle-main">
                      <span className="settle-who">
                        <span className="sr-only">{label}</span>
                        <span aria-hidden="true"><strong>{from}</strong> → <strong>{to}</strong></span>
                        {mine && <> <span className="chip">{t('You')}</span></>}
                      </span>
                      <span className="amount" aria-hidden="true">{money(x.amountMinor)}</span>
                    </div>
                    <div className="settle-actions">
                      {primary}
                      {extras.length > 0 && <details className="more"><summary>{t('More')}</summary><div className="settle-more">{extras}</div></details>}
                    </div>
                    {sameTransfer(repaying?.transfer, x) && repayCard}
                  </li>
                );
              })}</ul>
            )}
            {repaying && !dash.transfers.some((x) => sameTransfer(repaying.transfer, x)) && repayCard}
            {canWrite && !snap.expenses.some((e) => !e.deletedAt) && (
              <section className="stack" aria-labelledby="first-steps">
                <h2 id="first-steps">{t('Get started')}</h2>
                {(() => {
                  const go = (id: string) => { const el = document.getElementById(id); el?.scrollIntoView?.({ block: 'start' }); el?.querySelector<HTMLElement>('input,select,button')?.focus({ preventScroll: true }); };
                  const steps = [
                    { done: snap.participants.length > 1, label: t('Add the people on this trip (below).'), action: t('Add person'), run: () => go('add-person') },
                    { done: hasInvite || snap.participants.some((p) => p.claimedByUid && p.claimedByUid !== uid), label: t('Create an invite link so they can see and add expenses (below).'), action: t('Create invite link'), run: () => go('invite-someone') },
                    { done: liveExpenses(snap).length > 0, label: t('Add the first expense.'), action: t('Add first expense'), run: () => { setNotice(null); setEditing('new'); } },
                  ];
                  return (
                    <ol className="list checklist">{steps.map((st) => (
                      <li key={st.action}>
                        <span>{st.done ? <><span aria-hidden="true">✓</span><span className="sr-only">{t('Done')}: </span></> : null}{st.label}</span>
                        {!st.done && <button type="button" className="btn secondary" aria-label={`${st.action}: ${st.label}`} onClick={st.run}>{st.action}</button>}
                      </li>
                    ))}</ol>
                  );
                })()}
              </section>
            )}
          </>
        )}
      </section>

      {isEnabled('recurringExpenses') && (
        <RecurringPanel groupId={groupId} snap={snap} canWrite={canWrite} onAdd={(doc, date) => { setEditing(null); setOccurrence({ doc, date }); }}
          onNotice={(m) => { setNotice(m); void store.sync().catch(() => undefined); }} />
      )}
      <section className="card stack full expenses-card" aria-label={t('Expenses')}>
        <div className="section-heading full">
          <div><span className="eyebrow">{t('Your activity')}</span><h2>{t('Expenses')}</h2></div>
        </div>
        {occurrence && dash !== 'ERROR' && (
          <ExpenseDialog key={`${occurrence.doc.recurringId}-${occurrence.date}`} groupId={groupId} snap={snap} uid={uid} expense={null}
            initial={entryFromTemplate(occurrence.doc, occurrence.date, g.groupCurrencyCode)} newExpenseId={occurrenceExpenseId(occurrence.doc.recurringId, occurrence.date)}
            title={t('Add {0} for {1}', [occurrence.doc.description, occurrence.date])}
            canDelete={false} onDone={(m, r) => { setOccurrence(null); finish(m, r); }} onCancel={() => setOccurrence(null)} />
        )}
        {editing !== null && dash !== 'ERROR' && (
          <ExpenseDialog key={editing === 'new' ? 'new' : editing.expenseId + editing.revision} groupId={groupId} snap={snap} uid={uid} expense={editing === 'new' ? null : editing}
            canDelete={canWrite} onDone={finish} onCancel={() => setEditing(null)} />
        )}
        <div className="filters full">
          <label className="field">{t('Search by name or amount')}
            <input type="search" value={filters.text} onChange={(e) => { setFilters({ ...filters, text: e.target.value }); setScrollTop(0); }} />
          </label>
          <details className="filter-more">
            <summary>{extraFilters > 0 ? t('Filters ({0})', [extraFilters]) : t('Filters')}</summary>
            <div className="filter-fields">
          <label className="field">{t('Category')}
            <select value={filters.categoryId} onChange={(e) => { setFilters({ ...filters, categoryId: e.target.value }); setScrollTop(0); }}>
              <option value="">{t('All categories')}</option>
              {[...catLabels].map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <label className="field">{t('Paid by')}
            <select value={filters.payerId} onChange={(e) => { setFilters({ ...filters, payerId: e.target.value }); setScrollTop(0); }}>
              <option value="">{t('Anyone')}</option>
              {snap.participants.map((p) => <option key={p.participantId} value={p.participantId}>{p.displayName}{p.leftDate ? ` (${t('left')})` : ''}</option>)}
            </select>
          </label>
          <label className="field">{t('With')}
            <select value={filters.involvesId} onChange={(e) => { setFilters({ ...filters, involvesId: e.target.value }); setScrollTop(0); }}>
              <option value="">{t('Anyone')}</option>
              {snap.participants.map((p) => <option key={p.participantId} value={p.participantId}>{p.displayName}{p.leftDate ? ` (${t('left')})` : ''}</option>)}
            </select>
          </label>
          <label className="field">{t('When')}
            <select value={filters.period} onChange={(e) => { setFilters({ ...filters, period: e.target.value as DatePeriod }); setScrollTop(0); }}>
              <option value="">{t('Any time')}</option>
              <option value="last7">{t('Last 7 days')}</option>
              <option value="thisMonth">{t('This month')}</option>
              <option value="lastMonth">{t('Last month')}</option>
            </select>
          </label>
          <label className="field">{t('Show')}
            <select value={filters.flag} onChange={(e) => { setFilters({ ...filters, flag: e.target.value as RowFlag }); setScrollTop(0); }}>
              <option value="">{t('All')}</option>
              <option value="receipt">{t('With receipt')}</option>
            </select>
          </label>
          <label className="field">{t('From date')}
            <input type="date" value={filters.dateFrom} onChange={(e) => { setFilters({ ...filters, dateFrom: e.target.value }); setScrollTop(0); }} />
          </label>
          <label className="field">{t('To date')}
            <input type="date" value={filters.dateTo} onChange={(e) => { setFilters({ ...filters, dateTo: e.target.value }); setScrollTop(0); }} />
          </label>
          <label className="field">{t('Minimum amount')}
            <input type="text" inputMode="decimal" value={filters.minAmount} onChange={(e) => { setFilters({ ...filters, minAmount: e.target.value }); setScrollTop(0); }} />
          </label>
          <label className="field">{t('Maximum amount')}
            <input type="text" inputMode="decimal" value={filters.maxAmount} onChange={(e) => { setFilters({ ...filters, maxAmount: e.target.value }); setScrollTop(0); }} />
          </label>
          <label className="field">{t('Currency')}
            <select value={filters.currency} onChange={(e) => { setFilters({ ...filters, currency: e.target.value }); setScrollTop(0); }}>
              <option value="">{t('Any currency')}</option>
              {usedCurrencies.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
            </div>
          </details>
          {anyFilter && (
            <ul className="list chip-row" aria-label={t('Active filters')}>
              {activeChips.map((c) => <li key={c.key}><span className="chip">{c.label} <button type="button" className="chip-x" aria-label={t('Remove filter: {0}', [c.label])} onClick={() => { setFilters({ ...filters, [c.key]: '' }); setScrollTop(0); }}><span aria-hidden="true">×</span></button></span></li>)}
            </ul>
          )}
          {anyFilter && rows.length > 0 && <button type="button" className="btn secondary clear-filters" aria-label={t('Clear filters')} onClick={clearFilters}>{t('Clear all')}</button>}
        </div>
        {viewing && <PhotoViewer key={viewing.receiptId} groupId={groupId} expense={viewing} onClose={() => setViewing(null)} />}
        <ExportPanel groupId={groupId} snap={snap} refresh={sync} />
        {canWrite && isEnabled('splitwiseImport') && isEnabled('advancedSplits') ? (
          <SplitwiseImportPanel
            groupId={groupId}
            currencyCode={g.groupCurrencyCode}
            participants={snap.participants}
            onImported={() => { setNotice(t('Imported Splitwise expenses.')); void store.sync().catch(() => undefined); }}
          />
        ) : null}
        <p aria-live="polite">{t('{0} expenses', [rows.length])}</p>
        {rows.length === 0 && snap.status !== 'PARTIAL' && (hasExpenses
          ? <div className="empty-state compact"><p>{t('No expenses match these filters.')}</p><button type="button" className="btn secondary" onClick={clearFilters}>{t('Clear filters')}</button></div>
          : <div className="empty-state compact"><p>{canWrite ? t('No expenses yet. Add the first one.') : t('No expenses yet. The owner or an editor can add the first one.')}</p>
              {canWrite && <button type="button" className="btn" onClick={() => { setNotice(null); setEditing('new'); }}>{t('Add the first expense')}</button>}</div>)}
        {rows.length > 0 && (
          // Only the rows in view are mounted; the spacer keeps the scroll height of the full list.
          <div className="vlist full" style={{ height: Math.min(VIEWPORT, rows.length * rowHeight) }} tabIndex={0} role="region" aria-label={t('Expense list')}
            onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
            <ul className="list" style={{ height: rows.length * rowHeight, position: 'relative' }}>
              {rows.slice(range.start, range.end).map((e, i) => {
                const payment = e.categoryId === SETTLEMENT_CATEGORY;
                const title = payment ? t('{0} paid {1}', [names.get(e.payerParticipantId) ?? '', names.get(e.explicitParticipantIds?.[0] ?? '') ?? '']) : e.description;
                return (
                <li key={e.expenseId} className="vrow" style={{ top: (range.start + i) * rowHeight, height: rowHeight }}>
                  <span className="vrow-main"><strong>{title}</strong><br /><small>{e.expenseDate} · {payerIds(e).map((id) => names.get(id) ?? '').join(', ')} · {catLabels.get(e.categoryId ?? 'other') ?? ''}</small>{e.receiptId && <ReceiptStatus expense={e} receipts={snap.receipts} canWrite={canWrite} onView={setViewing} />}</span>
                  <span className="vrow-side"><span className="vrow-amount">{money(e.convertedGroupAmountMinor)}{e.originalCurrencyCode !== g.groupCurrencyCode && <><br /><small>{formatMoney(e.originalAmountMinor, e.originalCurrencyCode)}</small></>}</span>{canWrite && (payment
                    ? <button type="button" className="btn secondary danger icon-btn" aria-label={t('Delete payment: {0}', [title])} onClick={() => { setNotice(null); setRepayError(null); setDeletingPayment(e); }}><span aria-hidden="true">🗑</span><span className="sr-only">{t('Delete')}</span></button>
                    : !isSupportedShape(e) ? <small>{t('Saved by a newer MoniSplit')}</small> // editing here would drop the split it chose
                    : <button type="button" className="btn secondary icon-btn" aria-label={t('Edit {0}', [e.description])} onClick={() => { setNotice(null); setEditing(e); }}><span aria-hidden="true">✎</span><span className="sr-only">{t('Edit')}</span></button>)}</span>
                </li>
                );
              })}
            </ul>
          </div>
        )}
        {deletingPayment && (
          <div className="card stack" role="group" aria-label={t('Delete this payment?')}>
            <p>{t('Delete this payment? The amount is owed again.')}</p>
            {repayError && <p role="alert" className="error">{repayError}</p>}
            <div className="account-actions">
              <button type="button" className="btn danger" autoFocus disabled={repayBusy} onClick={() => void removePayment()}>{t('Delete payment')}</button>
              <button type="button" className="btn secondary" disabled={repayBusy} onClick={() => { setDeletingPayment(null); setRepayError(null); }}>{t('Cancel')}</button>
            </div>
          </div>
        )}
        {canWrite && snap.expenses.some((e) => e.deletedAt) && (
          <details>
            <summary>{t('Deleted expenses ({0})', [snap.expenses.filter((e) => e.deletedAt).length])}</summary>
            {restoreError && <p role="alert" className="error">{restoreError}</p>}
            <ul className="list">{snap.expenses.filter((e) => e.deletedAt).map((e) => (
              <li key={e.expenseId}>{e.categoryId === SETTLEMENT_CATEGORY ? t('{0} paid {1}', [names.get(e.payerParticipantId) ?? '', names.get(e.explicitParticipantIds?.[0] ?? '') ?? '']) : e.description} · {money(e.convertedGroupAmountMinor)} <button type="button" className="btn secondary" onClick={() => void restore(e)}>{t('Restore')}</button></li>
            ))}</ul>
          </details>
        )}
      </section>
      {dash && dash !== 'ERROR' && (
        <section className="card stack full lower-area">
        <h2 className="section">{t('People')}</h2>
        <div className="scroll-x full" tabIndex={0} role="region" aria-label={t('People')}>
          <table>
            <thead><tr><th scope="col">{t('Person')}</th><th scope="col" className="num">{t('Balance')}</th><th scope="col" className="num">{t('Paid')}</th><th scope="col" className="num">{t('Share')}</th></tr></thead>
            <tbody>{dash.people.map((p) => {
              const b = p.totals.balanceMinor;
              return <tr key={p.participantId}><th scope="row">{p.name}{left.has(p.participantId) && <> <small>({t('Former member')})</small></>}</th>
                <td className={`num bal ${b > 0 ? 'owed' : b < 0 ? 'owes' : 'even'}`}><span aria-hidden="true">{b > 0 ? '↑' : b < 0 ? '↓' : '✓'}</span> {b > 0 ? t('is owed {0}', [money(b)]) : b < 0 ? t('owes {0}', [money(-b)]) : t('settled')}</td>
                <td className="num">{money(p.totals.paidMinor)}</td><td className="num">{money(p.totals.shareMinor)}</td></tr>;
            })}</tbody>
          </table>
        </div>
        <Members groupId={groupId} startDate={g.accountingStartDate} people={snap.participants} uid={uid} canWrite={canWrite} isOwner={role === 'owner'} currency={g.groupCurrencyCode} balances={new Map(dash.people.map((p) => [p.participantId, p.totals.balanceMinor]))} onChanged={() => { void store.sync().catch(() => undefined); void myRole(groupId).then(setRole, () => undefined); }} onVotes={setVotesWaiting} onInvites={setHasInvite} />
        <h2 className="section">{t('By category')}</h2>
        <ul className="list">{dash.categories.map((c) => <li key={c.categoryId}>{c.label}: {money(c.minor)}</li>)}</ul>
        {dash.insights.largest.length > 0 && <>
          <h2 className="section">{t('Insights')}</h2>
          <p>{t('{0} a day over {1}', [money(dash.insights.perDayMinor), t(dash.insights.dayCount === 1 ? '{0} day' : '{0} days', [dash.insights.dayCount])])}{dash.peopleCount > 1 && <><br />{t('{0} per person', [money(dash.insights.perPersonMinor)])}</>}</p>
          {dash.insights.topMerchants.length > 0 && <>
            <h3>{t('Most spent at')}</h3>
            <ul className="list">{dash.insights.topMerchants.map((m) => <li key={m.key}>{m.label} ({t(m.count === 1 ? '{0} time' : '{0} times', [m.count])}): {money(m.minor)}</li>)}</ul>
          </>}
          <h3>{t('Biggest expenses')}</h3>
          <ul className="list">{dash.insights.largest.map((e) => <li key={e.expenseId}>{e.label || t('No description')} ({e.date}): {money(e.minor)}</li>)}</ul>
        </>}
        </section>
      )}
    </div>
  );
}
