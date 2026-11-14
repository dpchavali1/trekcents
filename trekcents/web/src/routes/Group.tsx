import type { ExpenseDoc, Role } from '../../../src/domain/schema';
import { SessionUnavailable } from '../auth/Unavailable';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { allocate, isSupportedShape, payerIds } from '../../../src/domain/allocate';
import { BUILT_IN_CATEGORIES, SETTLEMENT_CATEGORY } from '../../../src/domain/categories';
import { addedOnIfLate, todayIn } from '../../../src/domain/dates';
import { useToday } from '../groups/useToday';
import { involvedIds, type DatePeriod, type RowFlag } from '../../../src/domain/expenseFilter';
import { repaymentFields } from '../../../src/domain/repayment';
import type { Transfer } from '../../../src/domain/settle';
import { formatMoney } from '../../../src/domain/money';
import { useSession } from '../auth/session';
import { buildDashboard, filterExpenses, liveExpenses, NO_FILTERS, type Filters } from '../groups/dashboard';
import { myRole } from '../groups/api';
import { createExpense, deleteExpense, restoreExpense } from '../groups/mutations';
import { listRequests, requestExpenseChange } from '../groups/membership';
import { newId } from '../groups/api';
import { getStore } from '../groups/store';
import { RECEIPT_UPLOADED } from '../receipts/upload';
import { ExpenseDialog, awaitingMessage, serverMessage } from './ExpenseDialog';
import { RenameGroup } from './RenameGroup';
import { EditDescription } from './EditDescription';
import { CapturePanel, type CaptureMode } from '../capture/CapturePanel';
import { emptyEntry, type EntryState } from '../../../src/features/expenses/entryForm';
import { Members } from './Members';
import { ExportPanel } from './ExportPanel';
import { tripWrapUpText } from '../../../src/domain/tripWrapUp';
import { printableHtml } from '../../../src/domain/printableHtml';
import { GroupReport } from './GroupReport';
import { tripSummaryDoc } from '../../../src/domain/tripSummaryDoc';
import { printHtml } from '../groups/printHtml';
import { GuestLinkPanel } from './GuestLinkPanel';
import { ExpenseDetail } from './ExpenseDetail';
import { PhotoViewer, ReceiptStatus } from '../receipts/ReceiptStatus';
import { roleLabel, t, useLanguage } from '../i18n';
import { isEnabled } from '../../../src/config/features';
import { useFeatures } from '../useFeatures';
import { useOnline } from '../components/useOnline';
import { RecurringPanel } from './RecurringPanel';
import type { RecurringSeed } from '../../../src/domain/recurringSeed';
import { entryFromTemplate } from '../../../src/features/recurring/recurringModel';
import { occurrenceExpenseId } from '../../../src/domain/recurrence';
import type { RecurringDoc } from '../../../src/domain/schema';
import { SplitwiseImportPanel } from './SplitwiseImportPanel';
import { SettlementRequests, useSettlementRequests } from './SettlementRequests';
import { sendSettlementRequest } from '../groups/settlementRequests';
import { useDocumentTitle } from '../components/useDocumentTitle';
import { OfflineReason, offlineProps } from '../components/OfflineHint';
import { HelpLink } from '../components/HelpLink';
import { methodsFor, payLink, payMethodLabel } from '../../../src/domain/payLinks';
import { withParticipantLabels } from '../../../src/domain/participantLabels';
import { readPayHandles } from '../groups/localPrefs';
import { Icon } from '../components/Icon';
import { useShortcuts } from '../components/useShortcuts';

export const TABS = ['overview', 'expenses', 'people', 'insights'] as const;
/** Help answer each tab's "?" link opens. */
const TAB_HELP: Record<(typeof TABS)[number], string> = { overview: 'balances', expenses: 'add-expense', people: 'this-is-me', insights: 'balances' };
export type Tab = (typeof TABS)[number];
/** Old in-page anchors now live inside the People tab. */
const PEOPLE_ANCHORS = ['requests', 'add-person', 'invite-someone', 'choose-who'];
const tabFromHash = (): Tab => {
  const h = window.location.hash.slice(1);
  if ((TABS as readonly string[]).includes(h)) return h as Tab;
  return PEOPLE_ANCHORS.includes(h) ? 'people' : 'overview';
};

const POLL_MS = 5_000;
const MAX_BACKOFF_MS = 60_000;
const NOTICE_MS = 7_000;
/** Rows render in normal page flow, so a row is as tall as its content needs; long lists page in with "Show more". */
export const PAGE_SIZE = 25;

const filtersKey = (groupId: string) => `monisplit:filters:${groupId}`;
/** Filters last used in this group during this browser session (a convenience: any storage failure means no filters). */
function loadFilters(groupId: string): Filters {
  try {
    const raw = JSON.parse(sessionStorage.getItem(filtersKey(groupId)) ?? 'null') as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') return NO_FILTERS;
    const out: Record<string, string> = { ...NO_FILTERS };
    for (const k of Object.keys(NO_FILTERS)) if (typeof raw[k] === 'string') out[k] = raw[k] as string;
    return out as unknown as Filters;
  } catch { return NO_FILTERS; }
}
function saveFilters(groupId: string, f: Filters) {
  try {
    if (Object.values(f).some(Boolean)) sessionStorage.setItem(filtersKey(groupId), JSON.stringify(f));
    else sessionStorage.removeItem(filtersKey(groupId));
  } catch { /* storage unavailable */ }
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
  const rawSnap = useSyncExternalStore(store.subscribe, store.getSnapshot);
  // Group-scoped labels, so two people with the same name can be told apart wherever money is assigned or shown.
  // The store keeps a collection's array when it did not change and the whole snapshot when a poll brought nothing, so
  // labels, dashboard and insights below recompute only on a real change. Exports get rawSnap: their Name column is the
  // raw name and they add the labels in a column of their own.
  const labelled = useMemo(() => withParticipantLabels(rawSnap.participants), [rawSnap.participants]);
  const snap = useMemo(() => ({ ...rawSnap, participants: labelled }), [rawSnap, labelled]);
  const sync = useCallback(() => store.sync(), [store]);
  usePolling(sync, snap.status !== 'REVOKED');
  // Tone of the settle-up reminder text; Remind buttons below use it.
  // "Repeat monthly" from an expense: the recurring editor opens on this seed.
  const [repeatSeed, setRepeatSeed] = useState<RecurringSeed | null>(null);
  const [remindTone, setRemindTone] = useState<'friendly' | 'tripOver' | 'gentle'>('friendly');
  const [filters, setFilters] = useState<Filters>(() => loadFilters(groupId));
  useEffect(() => saveFilters(groupId, filters), [groupId, filters]);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [toolsOpen, setToolsOpen] = useState<'filters' | 'export' | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [editing, setEditing] = useState<ExpenseDoc | 'new' | null>(null);
  // Upload receipt / Paste transaction: held in this view only, so sign-out and account switch (which remount it) drop it.
  const [capture, setCapture] = useState<CaptureMode | null>(null);
  const [captured, setCaptured] = useState<EntryState | null>(null);
  const [viewing, setViewing] = useState<ExpenseDoc | null>(null);
  const [occurrence, setOccurrence] = useState<{ doc: RecurringDoc; date: string } | null>(null);
  // One status message for the whole page, shown under the header (the failing action keeps its own role="alert").
  const [notice, setNoticeRaw] = useState<string | null>(null);
  const [noticeWarn, setNoticeWarn] = useState(false);
  const setNotice = useCallback((m: string | null, warn = false) => { setNoticeRaw(m); setNoticeWarn(warn); }, []);
  const noticeRef = useRef<HTMLDivElement>(null);
  const [votesWaiting, setVotesWaiting] = useState(0);
  const [hasInvite, setHasInvite] = useState(false);
  // In-page tabs, kept in the URL hash (no route change). Every panel stays mounted (hidden when inactive) so filters,
  // forms and open dialogs survive a tab switch.
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const pendingJump = useRef<{ id: string; sel?: string } | null>(null);
  const selectTab = useCallback((next: Tab) => {
    setTab(next);
    try { window.history.replaceState(window.history.state, '', `#${next}`); } catch { /* the hash is a convenience */ }
  }, []);
  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const runJump = () => {
    const j = pendingJump.current; pendingJump.current = null;
    if (!j) return;
    const el = document.getElementById(j.id);
    el?.scrollIntoView?.({ block: 'start' });
    (j.sel ? el?.querySelector<HTMLElement>(j.sel) ?? el : el)?.focus({ preventScroll: true });
  };
  useLayoutEffect(runJump, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Switch to the tab that holds `id`, then scroll to it and focus it (or the first control matching `sel` inside it). */
  const jumpTo = (target: Tab, id: string, sel?: string) => {
    pendingJump.current = { id, sel };
    if (tab === target) runJump(); else selectTab(target);
  };
  const tabKey = (e: KeyboardEvent) => {
    const i = TABS.indexOf(tab);
    const next = e.key === 'ArrowRight' ? (i + 1) % TABS.length : e.key === 'ArrowLeft' ? (i + TABS.length - 1) % TABS.length : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault(); selectTab(TABS[next]); document.getElementById(`tab-${TABS[next]}`)?.focus();
  };
  const [detail, setDetail] = useState<ExpenseDoc | null>(null);
  const [deleteFirst, setDeleteFirst] = useState(false);
  const online = useOnline();
  // The store records a successful complete feed drain, not the start of a request or a render.
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  useEffect(() => {
    if (snap.status === 'COMPLETE' && store.lastCompletedAt !== null) setUpdatedAt(new Date(store.lastCompletedAt));
  }, [snap, store]);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const canWrite = role === 'owner' || role === 'editor';
  useShortcuts({
    '/': () => jumpTo('expenses', 'panel-expenses', 'input[type="search"]'),
    n: () => { if (canWrite) { setNotice(null); setEditing('new'); } },
  });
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
    setEditing(null); setCaptured(null); setNotice(msg, !!requestId); void store.sync().catch(() => undefined);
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
  // The accounting date is a dependency of its own: a page left open past midnight there must move "last 7 days" and
  // the month filters even when no poll brings a change (the store then keeps the same snapshot).
  const today = useToday(snap.group ? snap.group.accountingTimeZone : null); // undefined while loading
  const rows = useMemo(() => {
    return filterExpenses(liveExpenses(snap), filters, (e) => ({
      label: e.categoryId === SETTLEMENT_CATEGORY ? t('{0} paid {1}', [names.get(e.payerParticipantId) ?? '', names.get(e.explicitParticipantIds?.[0] ?? '') ?? '']) : '',
      today,
      groupCurrencyCode: snap.group?.groupCurrencyCode,
      involved: filters.involvesId && snap.group ? involvedIds(e as never, snap.participants, snap.group.accountingStartDate) : undefined,
      hasReceipt: !!e.receiptId,
    }));
  }, [snap, filters, names, today]);
  const reportExpenses = useMemo(() => liveExpenses(snap), [snap]);
  const usedCurrencies = useMemo(() => [...new Set(liveExpenses(snap).map((e) => e.originalCurrencyCode).filter(Boolean))].sort(), [snap]);
  const catLabels = useMemo(() => {
    const m = new Map<string, string>(BUILT_IN_CATEGORIES.map((c) => [c.id, c.label]));
    for (const c of snap.categories) m.set(c.categoryId, c.label);
    m.set(SETTLEMENT_CATEGORY, t('Payment'));
    return m;
  }, [snap.categories]);

  useDocumentTitle(snap.group?.name ?? t('Group'));
  const fromCreate = (useLocation().state as { created?: boolean } | null)?.created === true;
  useEffect(() => { if (fromCreate) setNotice(t('Group created.')); }, [fromCreate]);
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
  const tabLabels: Record<Tab, string> = { overview: t('Overview'), expenses: t('Expenses'), people: t('People'), insights: t('Insights') };
  // The search box is always visible, so only the other filters count toward "Filters (n)".
  const extraFilters = (Object.keys(filters) as (keyof Filters)[]).filter((k) => k !== 'text' && filters[k]).length;
  const anyFilter = extraFilters > 0 || !!filters.text;
  const clearFilters = () => { setFilters(NO_FILTERS); setLimit(PAGE_SIZE); };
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
  const shownRows = rows.slice(0, limit);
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
      <section className="stack full group-overview group-head">
        <Link className="back-link" to="/"><Icon name="arrow-left" size={16} /> {t('Back to groups')}</Link>
        <div className="group-head-row">
          <div className="group-head-main">
            <div className="group-title-row">
              <h1>{g.name}</h1>
              {role === 'owner' && <RenameGroup groupId={groupId} name={g.name} onRenamed={(m) => { setNotice(m); void store.sync().catch(() => undefined); }} />}
            </div>
            <div className="group-meta">
              {role && <span className="chip role-meta">{t('Your role: {0}', [roleLabel(role)])}</span>}
              {(updatedAt || !online || snap.status === 'OFFLINE_STALE') && (
                <span className="sync-line" aria-live="polite">
                  {!online && <><span className="chip warn"><Icon name="cloud-off" size={14} /> {t('Offline · showing saved balances')}</span>{' '}</>}
                  {online && snap.status === 'OFFLINE_STALE' && <><span className="chip warn"><Icon name="cloud-off" size={14} /> {t('Could not refresh · showing saved balances')}</span>{' '}</>}
                  {updatedAt && <small>{t('Updated {0}', [updatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })])}</small>}
                </span>
              )}
            </div>
            {g.description && <p className="group-description" data-testid="group-description">{g.description}</p>}
            {role === 'owner' && <EditDescription groupId={groupId} current={g.description ?? null} onSaved={(m) => { setNotice(m); void store.sync().catch(() => undefined); }} />}
            {role === 'viewer' && <p className="group-meta">{t('View only: you can see this group but not change it.')}</p>}
          </div>
          <div className="group-actions">
            {role === null && <span className="skeleton group-primary-action" role="status" aria-label={t('Checking your access…')} />}
            {canWrite && <button type="button" className="btn group-primary-action" aria-keyshortcuts="N" title={t('Shortcut: N')} onClick={() => { setNotice(null); setEditing('new'); }}>{t('Add expense')} <Icon name="plus" size={16} /></button>}
            {canWrite && snap.group && (
              <>
                <button type="button" className="btn secondary" onClick={() => { setNotice(null); setCapture('upload'); }}>{t('Upload receipt')}</button>
                <button type="button" className="btn secondary" onClick={() => { setNotice(null); setCapture('paste'); }}>{t('Paste transaction')}</button>
              </>
            )}
          </div>
        </div>
        {/* One region under the header: save/remind results, sync state and the pending-votes banner. */}
        <div className="status-region full">
          {notice && (
            <div ref={noticeRef} className={`notice row ${noticeWarn ? 'warn' : 'good'}`} role="status">
              <Icon name={noticeWarn ? 'alert' : 'check'} />
              <p>{notice}</p>
              <button type="button" className="notice-close" aria-label={t('Dismiss message')} onClick={() => setNotice(null)}><Icon name="x" /></button>
            </div>
          )}
          {snap.status === 'PARTIAL' && <div className="notice row" role="status"><Icon name="info" /><p>{t('Loading all expenses… totals appear when everything has loaded.')}</p></div>}
          {snap.status === 'OFFLINE_STALE' && <div className="notice row warn" role="status"><Icon name="alert" size={16} /><p>{t('Could not refresh. Showing what was last loaded.')}</p></div>}
          {dash === 'ERROR' && (() => {
            const newer = liveExpenses(snap).some((e) => !isSupportedShape(e));
            return (
              <div className="notice row bad" role="alert">
                <Icon name="alert" />
                <p>{newer ? t('This group has an expense from a newer version of MoniSplit. Reload the page to see its balances.') : t('Could not work out the totals for this group.')}</p>
                {newer && <button type="button" className="btn secondary" onClick={() => window.location.reload()}>{t('Reload page')}</button>}
              </div>
            );
          })()}
          {dash && dash !== 'ERROR' && votesWaiting > 0 && (
            <div className="notice row warn" role="note">
              <Icon name="alert" size={16} />
              <p>{votesWaiting === 1 ? t('1 request waiting for your vote') : t('{0} requests waiting for your vote', [votesWaiting])}</p>
              <button type="button" className="btn secondary" onClick={() => jumpTo('people', 'requests')}>{t('Review requests')}</button>
            </div>
          )}
        </div>
      </section>
      <div className="tabs-row">
      <div className="tabs full" role="tablist" aria-label={t('Group sections')} onKeyDown={tabKey}>
        {TABS.map((k) => (
          <button key={k} type="button" role="tab" id={`tab-${k}`} aria-selected={tab === k} aria-controls={`panel-${k}`} tabIndex={tab === k ? 0 : -1} className="tab" onClick={() => selectTab(k)}>{tabLabels[k]}</button>
        ))}
      </div>
      <HelpLink to={TAB_HELP[tab]} label={t('Help with {0}', [tabLabels[tab]])} />
      </div>

      <div role="tabpanel" id="panel-overview" aria-labelledby="tab-overview" className="stack full" hidden={tab !== 'overview'}>
      <section className="card stack full group-overview">
        {dash && dash !== 'ERROR' && (
          <>
            <div className="balance-wrap full">
              {dash.you ? (() => {
                const bal = dash.you.balanceMinor;
                const tone = bal > 0 ? 'owed' : bal < 0 ? 'owes' : 'even';
                return (
                  <div className={`balance-hero ${tone}`}>
                    <span className="hero-label">{t('Your position')}</span>
                    <strong className="hero-amount"><Icon name={bal > 0 ? 'arrow-up' : bal < 0 ? 'arrow-down' : 'check'} size={20} /> {bal > 0 ? t('You get back {0}', [money(bal)]) : bal < 0 ? t('You owe {0}', [money(-bal)]) : t('You are settled up')}</strong>
                  </div>
                );
              })() : <div className="notice" role="note"><span className="hero-label">{t('Your position')}</span><p>{t('Your account is not linked to a person in this group, so no balance is shown.')}</p>{snap.participants.some((p) => !p.claimedByUid && !p.leftDate) && <button type="button" className="btn secondary" onClick={() => jumpTo('people', 'choose-who')}>{t('Choose who you are')}</button>}</div>}
              <div className="summary-tile"><span>{t('Group total')}</span><strong>{money(dash.totalMinor)}</strong></div>
            </div>
            {settlementOn && (
              <SettlementRequests state={reqs} groupId={groupId} currency={g.groupCurrencyCode} canWrite={canWrite} names={names} money={money}
                onAct={(x) => startRepay(x, g.accountingTimeZone)} onNotice={setNotice} />
            )}
            <h2>{t('Settle up')}</h2>
            <p className="hint">{t('MoniSplit never moves money. Pay outside the app, then record it here.')}</p>
            {canWrite && dash.transfers.length > 0 && <OfflineReason id="settle-offline" />}
            {canWrite && dash.transfers.length > 0 && (
              <label className="field">{t('Reminder tone')}{' '}
                <select value={remindTone} onChange={(e) => setRemindTone(e.target.value as typeof remindTone)}>
                  <option value="friendly">{t('Friendly')}</option>
                  <option value="tripOver">{t('Wrapping up')}</option>
                  <option value="gentle">{t('Gentle nudge')}</option>
                </select>
              </label>
            )}
            {dash.transfers.length === 0 ? <p>{t('Everyone is settled up.')}</p> : (
              <ul className="list settle-list">{[...dash.transfers].sort((a, b) => Number(involvesYou(b)) - Number(involvesYou(a))).map((x) => {
                const from = names.get(x.fromParticipantId) ?? '', to = names.get(x.toParticipantId) ?? '';
                const label = t('{0} pays {1} {2}', [from, to, money(x.amountMinor)]);
                const mine = involvesYou(x);
                // When you are the one owed, the reminder also carries a pay link per saved handle that fits the group's currency (handles stay in this browser).
                const payLines = x.toParticipantId === dash.you?.participantId
                  ? (() => { const h = readPayHandles(uid); return methodsFor(h, g.groupCurrencyCode).map((m) => t('Pay via {0}: {1}', [payMethodLabel(m), payLink(m, h[m]!, x.amountMinor, g.groupCurrencyCode, g.name, to)])); })()
                  : [];
                const args = [from, to, money(x.amountMinor), g.name];
                const body = remindTone === 'tripOver' ? t("Hi {0}, “{3}” has wrapped up. Here's what's left to settle: you owe {1} {2}. Whenever you get a chance, thanks!", args)
                  : remindTone === 'gentle' ? t('Hi {0}, a quick nudge about “{3}”: {2} to {1} is still open. No rush, and thanks!', args)
                  : t("Hi {0}, MoniSplit shows you owe {1} {2} for “{3}”. Once it's paid, it can be marked as paid in the app.", args);
                const message = [body, ...payLines].join('\n');
                const reminder = x.fromParticipantId !== dash.you?.participantId && (
                  <button type="button" className="btn secondary" aria-label={t('Send a reminder to {0}', [from])} onClick={() => void remind(message)}>{t('Remind')}</button>
                );
                const request = settlementOn && canWrite && x.toParticipantId === dash.you?.participantId && (
                  <button type="button" className="btn secondary" aria-label={t('Request payment from {0}', [from])} onClick={() => void askForPayment(x, g.groupCurrencyCode, from)}>{t('Request payment')}</button>
                );
                // One primary action per row; the rest sit under "More".
                const primary = canWrite
                  ? <button type="button" className="btn secondary" aria-label={t('Mark as paid: {0}', [label])} {...offlineProps(online, 'settle-offline')} onClick={() => { if (online) startRepay(x, g.accountingTimeZone); }}>{t('Mark as paid')}</button>
                  : reminder;
                const extras = canWrite ? [request && <Fragment key="request">{request}</Fragment>, reminder && <Fragment key="reminder">{reminder}</Fragment>].filter(Boolean) : [];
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
                  const go = (id: string) => jumpTo('people', id, 'input,select,button');
                  const steps = [
                    { done: snap.participants.length > 1, label: t('Add the people in this group (below).'), action: t('Add person'), run: () => go('add-person') },
                    { done: hasInvite || snap.participants.some((p) => p.claimedByUid && p.claimedByUid !== uid), label: t('Create an invite link so they can see and add expenses (below).'), action: t('Create invite link'), run: () => go('invite-someone') },
                    { done: liveExpenses(snap).length > 0, label: t('Add the first expense.'), action: t('Add first expense'), run: () => { setNotice(null); setEditing('new'); } },
                  ];
                  return (
                    <ol className="list checklist">{steps.map((st) => (
                      <li key={st.action}>
                        <span>{st.done ? <><Icon name="check" size={16} /><span className="sr-only">{t('Done')}: </span></> : null}{st.label}</span>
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
        <RecurringPanel groupId={groupId} snap={snap} canWrite={canWrite} seed={repeatSeed} onSeedDone={() => setRepeatSeed(null)} onAdd={(doc, date) => { setEditing(null); setOccurrence({ doc, date }); }}
          onNotice={(m) => { setNotice(m); void store.sync().catch(() => undefined); }} />
      )}
      </div>

      <div role="tabpanel" id="panel-expenses" aria-labelledby="tab-expenses" className="stack full" hidden={tab !== 'expenses'}>
      <section className="card stack full expenses-card" aria-label={t('Expenses')}>
        <h2 className="list-count" aria-live="polite">{rows.length === 1 ? t('{0} expense', [rows.length]) : t('{0} expenses', [rows.length])}</h2>
        <div className="expense-tools full">
          <div className="toolbar">
            <label className="toolbar-search">
              <span className="sr-only">{t('Search by name or amount')}</span>
              <input type="search" aria-keyshortcuts="/" placeholder={t('Search by name or amount')} value={filters.text} onChange={(e) => { setFilters({ ...filters, text: e.target.value }); setLimit(PAGE_SIZE); }} />
            </label>
            <button type="button" className="btn secondary toolbar-btn" aria-expanded={toolsOpen === 'filters'} aria-controls="expense-filters" onClick={() => setToolsOpen(toolsOpen === 'filters' ? null : 'filters')}>
              <Icon name="filter" size={16} />{extraFilters > 0 ? t('Filters ({0})', [extraFilters]) : t('Filters')}
            </button>
            <button type="button" className="btn secondary toolbar-btn" aria-expanded={toolsOpen === 'export'} aria-controls="expense-export" onClick={() => setToolsOpen(toolsOpen === 'export' ? null : 'export')}>
              <Icon name="share" size={16} />{t('Share and export')}
            </button>
          </div>
          <div className="help-chips quick-filters" role="group" aria-label={t('Quick filters')}>
            {([['thisMonth', 'period', t('This month')], ['last7', 'period', t('Last 7 days')], ['receipt', 'flag', t('With receipt')]] as const).map(([value, key, label]) => (
              <button key={value} type="button" className="help-chip" aria-pressed={filters[key] === value}
                onClick={() => { setFilters({ ...filters, [key]: filters[key] === value ? '' : value }); setLimit(PAGE_SIZE); }}>{label}</button>
            ))}
          </div>
          <div id="expense-filters" className="tool-panel" hidden={toolsOpen !== 'filters'}>
            <div className="filter-fields">
          <label className="field">{t('Category')}
            <select value={filters.categoryId} onChange={(e) => { setFilters({ ...filters, categoryId: e.target.value }); setLimit(PAGE_SIZE); }}>
              <option value="">{t('All categories')}</option>
              {[...catLabels].map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <label className="field">{t('Paid by')}
            <select value={filters.payerId} onChange={(e) => { setFilters({ ...filters, payerId: e.target.value }); setLimit(PAGE_SIZE); }}>
              <option value="">{t('Anyone')}</option>
              {snap.participants.map((p) => <option key={p.participantId} value={p.participantId}>{p.displayName}{p.leftDate ? ` (${t('left')})` : ''}</option>)}
            </select>
          </label>
          <label className="field">{t('With')}
            <select value={filters.involvesId} onChange={(e) => { setFilters({ ...filters, involvesId: e.target.value }); setLimit(PAGE_SIZE); }}>
              <option value="">{t('Anyone')}</option>
              {snap.participants.map((p) => <option key={p.participantId} value={p.participantId}>{p.displayName}{p.leftDate ? ` (${t('left')})` : ''}</option>)}
            </select>
          </label>
          <label className="field">{t('When')}
            <select value={filters.period} onChange={(e) => { setFilters({ ...filters, period: e.target.value as DatePeriod }); setLimit(PAGE_SIZE); }}>
              <option value="">{t('Any time')}</option>
              <option value="last7">{t('Last 7 days')}</option>
              <option value="thisMonth">{t('This month')}</option>
              <option value="lastMonth">{t('Last month')}</option>
            </select>
          </label>
          <label className="field">{t('Show')}
            <select value={filters.flag} onChange={(e) => { setFilters({ ...filters, flag: e.target.value as RowFlag }); setLimit(PAGE_SIZE); }}>
              <option value="">{t('All')}</option>
              <option value="receipt">{t('With receipt')}</option>
            </select>
          </label>
          <label className="field">{t('From date')}
            <input type="date" value={filters.dateFrom} onChange={(e) => { setFilters({ ...filters, dateFrom: e.target.value }); setLimit(PAGE_SIZE); }} />
          </label>
          <label className="field">{t('To date')}
            <input type="date" value={filters.dateTo} onChange={(e) => { setFilters({ ...filters, dateTo: e.target.value }); setLimit(PAGE_SIZE); }} />
          </label>
          <label className="field">{t('Minimum amount')}
            <input type="text" inputMode="decimal" value={filters.minAmount} onChange={(e) => { setFilters({ ...filters, minAmount: e.target.value }); setLimit(PAGE_SIZE); }} />
          </label>
          <label className="field">{t('Maximum amount')}
            <input type="text" inputMode="decimal" value={filters.maxAmount} onChange={(e) => { setFilters({ ...filters, maxAmount: e.target.value }); setLimit(PAGE_SIZE); }} />
          </label>
          <label className="field">{t('Currency')}
            <select value={filters.currency} onChange={(e) => { setFilters({ ...filters, currency: e.target.value }); setLimit(PAGE_SIZE); }}>
              <option value="">{t('Any currency')}</option>
              {usedCurrencies.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
            </div>
          </div>
          <ExportPanel id="expense-export" open={toolsOpen === 'export'} groupId={groupId} snap={rawSnap} refresh={sync} canLink={role === 'owner' && isEnabled('guestLinks')} isOwner={role === 'owner'} />
          {anyFilter && (
            <ul className="list chip-row" aria-label={t('Active filters')}>
              {activeChips.map((c) => <li key={c.key}><span className="chip">{c.label} <button type="button" className="chip-x" aria-label={t('Remove filter: {0}', [c.label])} onClick={() => { setFilters({ ...filters, [c.key]: '' }); setLimit(PAGE_SIZE); }}><Icon name="x" /></button></span></li>)}
            </ul>
          )}
          {anyFilter && rows.length > 0 && <button type="button" className="btn secondary clear-filters" aria-label={t('Clear filters')} onClick={clearFilters}>{t('Clear all')}</button>}
        </div>
        {rows.length === 0 && snap.status !== 'PARTIAL' && (hasExpenses
          ? <div className="empty-state compact"><p>{t('No expenses match these filters.')}</p><button type="button" className="btn secondary" onClick={clearFilters}>{t('Clear filters')}</button></div>
          : <div className="empty-state compact"><p>{canWrite ? t('No expenses yet. Add the first one.') : t('No expenses yet. The owner or an editor can add the first one.')}</p>
              {canWrite && <button type="button" className="btn" onClick={() => { setNotice(null); setEditing('new'); }}>{t('Add the first expense')}</button>}</div>)}
        {rows.length > 0 && (
          // Rows flow with the page and size to their content, so nothing can clip; long lists page in.
          <div className="vlist full" role="region" aria-label={t('Expense list')}>
            <ul className="list">
              {shownRows.map((e) => {
                const payment = e.categoryId === SETTLEMENT_CATEGORY;
                const title = payment ? t('{0} paid {1}', [names.get(e.payerParticipantId) ?? '', names.get(e.explicitParticipantIds?.[0] ?? '') ?? '']) : e.description;
                return (
                <li key={e.expenseId} className="vrow">
                  <span className="vrow-main"><button type="button" className="row-title" aria-haspopup="dialog" onClick={() => { setDeleteFirst(false); setDetail(e); }}><strong>{title}</strong></button><span className="row-meta"><small>{e.expenseDate} · {payerIds(e).map((id) => names.get(id) ?? '').join(', ')} · {catLabels.get(e.categoryId ?? 'other') ?? ''}{(() => { const on = addedOnIfLate((e as { createdAt?: unknown }).createdAt, e.expenseDate, g.accountingStartDate, g.accountingTimeZone); return on ? ` · ${t('added {0}', [on])}` : ''; })()}</small>{e.receiptId && <ReceiptStatus expense={e} receipts={snap.receipts} canWrite={canWrite} onView={setViewing} />}</span></span>
                  <span className="vrow-side"><span className="vrow-amount"><strong>{money(e.convertedGroupAmountMinor)}</strong>{e.originalCurrencyCode !== g.groupCurrencyCode && <small>{formatMoney(e.originalAmountMinor, e.originalCurrencyCode)}</small>}</span>{canWrite && (payment
                    ? <button type="button" className="btn secondary danger icon-btn" aria-label={t('Delete payment: {0}', [title])} onClick={() => { setNotice(null); setRepayError(null); setDeletingPayment(e); }}><Icon name="trash" /><span className="sr-only">{t('Delete')}</span></button>
                    : !isSupportedShape(e) ? <small>{t('Saved by a newer MoniSplit')}</small> // editing here would drop the split it chose
                    : <button type="button" className="btn secondary icon-btn" aria-label={t('Edit {0}', [e.description])} onClick={() => { setNotice(null); setEditing(e); }}><Icon name="pencil" /><span className="sr-only">{t('Edit')}</span></button>)}</span>
                </li>
                );
              })}
            </ul>
            {rows.length > shownRows.length && (
              <div className="list-more">
                <span aria-live="polite">{t('Showing {0} of {1}', [shownRows.length, rows.length])}</span>
                <button type="button" className="btn secondary" onClick={() => setLimit(limit + PAGE_SIZE)}>{t('Show more')}</button>
              </div>
            )}
          </div>
        )}
        {canWrite && isEnabled('splitwiseImport') && isEnabled('advancedSplits') ? (
          <SplitwiseImportPanel
            groupId={groupId}
            currencyCode={g.groupCurrencyCode}
            participants={snap.participants}
            onImported={() => { setNotice(t('Imported Splitwise expenses.')); void store.sync().catch(() => undefined); }}
          />
        ) : null}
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
      </div>

      <div role="tabpanel" id="panel-people" aria-labelledby="tab-people" className="stack full" hidden={tab !== 'people'}>
        {dash && dash !== 'ERROR' ? (
          <section className="card stack full lower-area" aria-label={t('People')}>
        <Members groupId={groupId} startDate={g.accountingStartDate} people={rawSnap.participants} uid={uid} canWrite={canWrite} isOwner={role === 'owner'} currency={g.groupCurrencyCode} balances={new Map(dash.people.map((p) => [p.participantId, p.totals.balanceMinor]))} totals={new Map(dash.people.map((p) => [p.participantId, { paid: p.totals.paidMinor, share: p.totals.shareMinor }]))} onChanged={() => { void store.sync().catch(() => undefined); void myRole(groupId).then(setRole, () => undefined); }} onVotes={setVotesWaiting} onInvites={setHasInvite} />
        {canWrite && isEnabled('guestLinks') && <GuestLinkPanel groupId={groupId} isOwner={role === 'owner'} />}
          </section>
        ) : <div className="card full"><p>{t('People appear here once the group has loaded.')}</p></div>}
      </div>

      <div role="tabpanel" id="panel-insights" aria-labelledby="tab-insights" className="stack full" hidden={tab !== 'insights'}>
        {dash && dash !== 'ERROR' && dash.totalMinor > 0 && (
          <GroupReport
            participants={snap.participants}
            expenses={reportExpenses}
            accountingStartDate={g.accountingStartDate}
            money={money}
            category={(id) => BUILT_IN_CATEGORIES.some((b) => b.id === id) ? t(catLabels.get(id) ?? id) : catLabels.get(id) ?? id}
          />
        )}
        {dash && dash !== 'ERROR' ? (
          <section className="card stack full lower-area" aria-label={t('Insights')}>
        <h2 className="section">{t('By category')}</h2>
        {dash.categories.length === 0 ? <p>{t('No spending yet.')}</p> : (
          <ul className="list cat-bars full">{dash.categories.map((c) => (
            <li key={c.categoryId}>
              <span className="cat-name">{c.label}</span>
              <span className="cat-amount">{money(c.minor)}</span>
              <span className="cat-track" aria-hidden="true"><span className="cat-fill" style={{ width: `${Math.max(2, Math.round((Math.max(0, c.minor) / Math.max(1, ...dash.categories.map((x) => x.minor))) * 100))}%` }} /></span>
            </li>
          ))}</ul>
        )}
        {dash.insights.largest.length > 0 && <>
          <h2 className="section">{t('Highlights')}</h2>
          <p>{t('{0} a day over {1}', [money(dash.insights.perDayMinor), t(dash.insights.dayCount === 1 ? '{0} day' : '{0} days', [dash.insights.dayCount])])}{dash.peopleCount > 1 && <><br />{t('{0} per person', [money(dash.insights.perPersonMinor)])}</>}</p>
          {dash.insights.topMerchants.length > 0 && <>
            <h3>{t('Most spent at')}</h3>
            <ul className="list">{dash.insights.topMerchants.map((m) => <li key={m.key}>{m.label} ({t(m.count === 1 ? '{0} time' : '{0} times', [m.count])}): {money(m.minor)}</li>)}</ul>
          </>}
          <h3>{t('Biggest expenses')}</h3>
          <ul className="list">{dash.insights.largest.map((e) => <li key={e.expenseId}>{e.label || t('No description')} ({e.date}): {money(e.minor)}</li>)}</ul>
          {(() => {
            const payer = [...dash.people].sort((a, b) => b.totals.paidMinor - a.totals.paidMinor)[0];
            const input = {
              groupName: snap.group?.name ?? '', totalMinor: dash.totalMinor, peopleCount: dash.peopleCount, insights: dash.insights,
              topCategory: dash.categories[0] ? { label: dash.categories[0].label, minor: dash.categories[0].minor } : null,
              topPayer: payer ? { name: payer.name, paidMinor: payer.totals.paidMinor } : null, day: (d: string) => d, money,
            };
            const labels = { heading: t('Group wrap-up: {0}'), total: t('Total'), perPerson: t('Per person'), days: t('Days'), biggest: t('Biggest expense'), priciestDay: t('Priciest day'), topCategory: t('Top category'), paidMost: t('Paid the most') };
            const pdf = () => printHtml(printableHtml(tripSummaryDoc({
              ...input, generatedOn: new Date().toISOString().slice(0, 10),
              people: dash.people.map((p) => ({ name: p.name, paidMinor: p.totals.paidMinor, shareMinor: p.totals.shareMinor, balanceMinor: p.totals.balanceMinor })),
              transfers: dash.transfers.map((x) => ({ from: names.get(x.fromParticipantId) ?? '', to: names.get(x.toParticipantId) ?? '', amountMinor: x.amountMinor })),
              categories: dash.categories,
            }, { ...labels, subtitle: t('Created {0} with MoniSplit'), people: t('People'), name: t('Name'), paid: t('Paid'), share: t('Share'), balance: t('Balance'),
              toSettle: t('To settle'), allSettled: t('All settled up'), byCategory: t('By category'), disclaimer: t('Suggested only. MoniSplit never moves money.') })));
            return <>
              <button type="button" className="btn secondary" onClick={() => void navigator.clipboard.writeText(tripWrapUpText(input, labels)).then(() => setNotice(t('Copied'))).catch(() => setNotice(t('Could not copy the reminder.'), true))}>{t('Copy group wrap-up')}</button>
              <button type="button" className="btn secondary" onClick={pdf}>{t('Print or save group PDF')}</button>
            </>;
          })()}
        </>}
          </section>
        ) : <div className="card full"><p>{t('Insights appear here once the group has loaded.')}</p></div>}
      </div>

      {occurrence && dash !== 'ERROR' && (
        <ExpenseDialog key={`${occurrence.doc.recurringId}-${occurrence.date}`} groupId={groupId} snap={snap} uid={uid} expense={null}
          initial={entryFromTemplate(occurrence.doc, occurrence.date, g.groupCurrencyCode)} newExpenseId={occurrenceExpenseId(occurrence.doc.recurringId, occurrence.date)}
          title={t('Add {0} for {1}', [occurrence.doc.description, occurrence.date])}
          canDelete={false} onDone={(m, r) => { setOccurrence(null); finish(m, r); }} onCancel={() => setOccurrence(null)} />
      )}
      {capture && canWrite && dash !== 'ERROR' && (
        <CapturePanel mode={capture} snap={snap} base={emptyEntry(todayIn(g.accountingTimeZone), snap.participants.find((p) => p.claimedByUid === uid)?.participantId ?? null)}
          onOpen={(entry) => { setCapture(null); setCaptured(entry); }} onClose={() => setCapture(null)} />
      )}
      {captured && canWrite && dash !== 'ERROR' && (
        <ExpenseDialog key="captured" groupId={groupId} snap={snap} uid={uid} expense={null} initial={captured} canDelete={false} onDone={finish} onCancel={() => setCaptured(null)} />
      )}
      {editing !== null && dash !== 'ERROR' && (
        <ExpenseDialog key={editing === 'new' ? 'new' : editing.expenseId + editing.revision} groupId={groupId} snap={snap} uid={uid} expense={editing === 'new' ? null : editing}
          canDelete={canWrite} startDelete={deleteFirst} onDone={finish} onCancel={() => setEditing(null)}
          onRepeat={canWrite && isEnabled('recurringExpenses') ? (seed) => { setEditing(null); setRepeatSeed(seed); selectTab('overview'); } : undefined} />
      )}
      {viewing && <PhotoViewer key={viewing.receiptId} groupId={groupId} expense={viewing} onClose={() => setViewing(null)} />}
      {detail && (() => {
        const payment = detail.categoryId === SETTLEMENT_CATEGORY;
        const title = payment ? t('{0} paid {1}', [names.get(detail.payerParticipantId) ?? '', names.get(detail.explicitParticipantIds?.[0] ?? '') ?? '']) : detail.description;
        let split: { id: string; name: string; minor: number }[] | null = null;
        try { split = [...allocate(detail as never, snap.participants as never, g.accountingStartDate)].map(([id, minor]) => ({ id, name: names.get(id) ?? '', minor })).filter((x) => x.minor !== 0); } catch { split = null; }
        return (
          <ExpenseDetail expense={detail} title={title} category={catLabels.get(detail.categoryId ?? 'other') ?? ''} payers={payerIds(detail).map((id) => names.get(id) ?? '')}
            money={money} split={split} receipts={snap.receipts} canWrite={canWrite} editable={isSupportedShape(detail)} payment={payment} addedOn={addedOnIfLate(detail.createdAt, detail.expenseDate, g.accountingStartDate, g.accountingTimeZone)}
            onClose={() => setDetail(null)}
            onViewPhoto={(e) => { setDetail(null); setViewing(e); }}
            onEdit={() => { const d = detail; setDetail(null); setNotice(null); setDeleteFirst(false); setEditing(d); }}
            onDelete={() => { const d = detail; setDetail(null); setNotice(null); setRepayError(null); if (payment) setDeletingPayment(d); else { setDeleteFirst(true); setEditing(d); } }} />
        );
      })()}
    </div>
  );
}