import type { ExpenseDoc, Role } from '../../../src/domain/schema';
import { SessionUnavailable } from '../auth/Unavailable';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Link, useParams } from 'react-router';
import { BUILT_IN_CATEGORIES } from '../../../src/domain/categories';
import { formatMoney } from '../../../src/domain/money';
import { useSession } from '../auth/session';
import { buildDashboard, filterExpenses, liveExpenses, NO_FILTERS, visibleRange, type Filters } from '../groups/dashboard';
import { myRole } from '../groups/api';
import { restoreExpense } from '../groups/mutations';
import { newId } from '../groups/api';
import { getStore } from '../groups/store';
import { RECEIPT_UPLOADED } from '../receipts/upload';
import { ExpenseDialog, serverMessage } from './ExpenseDialog';
import { Members } from './Members';
import { ExportPanel } from './ExportPanel';
import { PhotoViewer, ReceiptStatus } from '../receipts/ReceiptStatus';
import { t, useLanguage } from '../i18n';

const POLL_MS = 5_000;
const MAX_BACKOFF_MS = 60_000;
export const ROW_HEIGHT = 112;
export const VIEWPORT = 480;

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
  const [notice, setNotice] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const canWrite = role === 'owner' || role === 'editor';
  useEffect(() => { void myRole(groupId).then(setRole, () => undefined); }, [groupId]);
  const finish = (msg: string) => { setEditing(null); setNotice(msg); void store.sync().catch(() => undefined); };
  const restore = async (e: ExpenseDoc) => {
    setRestoreError(null);
    try { await restoreExpense(newId(), groupId, e.expenseId, e.revision); finish(t('Restored')); } catch (err) { setRestoreError(serverMessage(err)); }
  };

  const dash = useMemo(() => buildDashboard(snap, uid), [snap, uid]);
  const names = useMemo(() => new Map(snap.participants.map((p) => [p.participantId, p.displayName])), [snap.participants]);
  const rows = useMemo(() => filterExpenses(liveExpenses(snap), filters), [snap, filters]);
  const catLabels = useMemo(() => {
    const m = new Map<string, string>(BUILT_IN_CATEGORIES.map((c) => [c.id, c.label]));
    for (const c of snap.categories) m.set(c.categoryId, c.label);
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
  const range = visibleRange(rows.length, scrollTop, VIEWPORT, ROW_HEIGHT);

  return (
    <div className="stack full">
      <section className="card stack full group-overview">
        <Link className="back-link" to="/">← {t('Back to groups')}</Link>
        <span className="eyebrow">{t('Group overview')}</span>
        <h1>{g.name}</h1>
        {canWrite && <button type="button" className="btn group-primary-action" onClick={() => { setNotice(null); setEditing('new'); }}>{t('Add expense')} <span aria-hidden="true">＋</span></button>}
        {snap.status === 'PARTIAL' && <p role="status">{t('Loading all expenses… totals appear when everything has loaded.')}</p>}
        {snap.status === 'REFRESHING' && <p role="status">{t('Refreshing…')}</p>}
        {snap.status === 'OFFLINE_STALE' && <p role="status">{t('Could not refresh. Showing what was last loaded.')}</p>}
        {dash === 'ERROR' && <p role="alert" className="error">{t('Could not work out the totals for this group.')}</p>}
        {dash && dash !== 'ERROR' && (
          <>
            <div className="summary-grid full">
              <div className="summary-tile"><span>{t('Group total')}</span><strong>{money(dash.totalMinor)}</strong></div>
              {dash.you
                ? <div className="summary-tile accent-tile"><span>{t('Your position')}</span><strong>{dash.you.balanceMinor >= 0 ? t('You get back {0}', [money(dash.you.balanceMinor)]) : t('You owe {0}', [money(-dash.you.balanceMinor)])}</strong></div>
                : <div className="summary-tile"><span>{t('Your position')}</span><p>{t('Your account is not linked to a person in this group, so no balance is shown.')}</p></div>}
            </div>
            <h2>{t('Settle up')}</h2>
            {dash.transfers.length === 0 ? <p>{t('Everyone is settled up.')}</p> : (
              <ul className="list">{dash.transfers.map((x) => <li key={x.fromParticipantId + x.toParticipantId}>{t('{0} pays {1} {2}', [names.get(x.fromParticipantId) ?? '', names.get(x.toParticipantId) ?? '', money(x.amountMinor)])}</li>)}</ul>
            )}
            {canWrite && !snap.expenses.some((e) => !e.deletedAt) && (
              <section className="stack" aria-labelledby="first-steps">
                <h2 id="first-steps">{t('Get started')}</h2>
                <ol className="list">
                  <li>{snap.participants.length > 1 ? '✓ ' : ''}{t('Add the people on this trip (below).')}</li>
                  <li>{t('Create an invite link so they can see and add expenses (below).')}</li>
                  <li>{t('Add the first expense.')}</li>
                </ol>
              </section>
            )}
            <h2>{t('People')}</h2>
            <div className="scroll-x full" tabIndex={0} role="region" aria-label={t('People')}>
              <table>
                <thead><tr><th scope="col">{t('Person')}</th><th scope="col">{t('Paid')}</th><th scope="col">{t('Share')}</th><th scope="col">{t('Balance')}</th></tr></thead>
                <tbody>{dash.people.map((p) => <tr key={p.participantId}><th scope="row">{p.name}</th><td>{money(p.totals.paidMinor)}</td><td>{money(p.totals.shareMinor)}</td><td>{money(p.totals.balanceMinor)}</td></tr>)}</tbody>
              </table>
            </div>
            <Members groupId={groupId} startDate={g.accountingStartDate} people={snap.participants} uid={uid} canWrite={canWrite} isOwner={role === 'owner'} onChanged={() => { void store.sync().catch(() => undefined); void myRole(groupId).then(setRole, () => undefined); }} />
            <h2>{t('By category')}</h2>
            <ul className="list">{dash.categories.map((c) => <li key={c.categoryId}>{c.label}: {money(c.minor)}</li>)}</ul>
          </>
        )}
      </section>

      <section className="card stack full expenses-card" aria-label={t('Expenses')}>
        <div className="section-heading full">
          <div><span className="eyebrow">{t('Your activity')}</span><h2>{t('Expenses')}</h2></div>
        </div>
        {notice && <p role="status">{notice}</p>}
        {editing !== null && dash !== 'ERROR' && (
          <ExpenseDialog key={editing === 'new' ? 'new' : editing.expenseId + editing.revision} groupId={groupId} snap={snap} uid={uid} expense={editing === 'new' ? null : editing}
            canDelete={canWrite} onDone={finish} onCancel={() => setEditing(null)} />
        )}
        <div className="filters full">
          <label className="field">{t('Search')}
            <input type="search" value={filters.text} onChange={(e) => { setFilters({ ...filters, text: e.target.value }); setScrollTop(0); }} />
          </label>
          <label className="field">{t('Category')}
            <select value={filters.categoryId} onChange={(e) => { setFilters({ ...filters, categoryId: e.target.value }); setScrollTop(0); }}>
              <option value="">{t('All categories')}</option>
              {[...catLabels].map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <label className="field">{t('Paid by')}
            <select value={filters.payerId} onChange={(e) => { setFilters({ ...filters, payerId: e.target.value }); setScrollTop(0); }}>
              <option value="">{t('Anyone')}</option>
              {snap.participants.map((p) => <option key={p.participantId} value={p.participantId}>{p.displayName}</option>)}
            </select>
          </label>
        </div>
        {viewing && <PhotoViewer key={viewing.receiptId} groupId={groupId} expense={viewing} onClose={() => setViewing(null)} />}
        <ExportPanel snap={snap} refresh={sync} />
        <p aria-live="polite">{t('{0} expenses', [rows.length])}</p>
        {rows.length > 0 && (
          // Only the rows in view are mounted; the spacer keeps the scroll height of the full list.
          <div className="vlist full" style={{ height: Math.min(VIEWPORT, rows.length * ROW_HEIGHT) }} tabIndex={0} role="region" aria-label={t('Expense list')}
            onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
            <ul className="list" style={{ height: rows.length * ROW_HEIGHT, position: 'relative' }}>
              {rows.slice(range.start, range.end).map((e, i) => (
                <li key={e.expenseId} className="vrow" style={{ top: (range.start + i) * ROW_HEIGHT, height: ROW_HEIGHT }}>
                  <span><strong>{e.description}</strong><br /><small>{e.expenseDate} · {names.get(e.payerParticipantId) ?? ''} · {catLabels.get(e.categoryId ?? 'other') ?? ''}</small>{e.receiptId && <ReceiptStatus expense={e} receipts={snap.receipts} canWrite={canWrite} onView={setViewing} />}</span>
                  <span>{canWrite && <button type="button" className="btn secondary" aria-label={t('Edit {0}', [e.description])} onClick={() => { setNotice(null); setEditing(e); }}>{t('Edit')}</button>} {money(e.convertedGroupAmountMinor)}{e.originalCurrencyCode !== g.groupCurrencyCode && <><br /><small>{formatMoney(e.originalAmountMinor, e.originalCurrencyCode)}</small></>}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {canWrite && snap.expenses.some((e) => e.deletedAt) && (
          <details>
            <summary>{t('Deleted expenses ({0})', [snap.expenses.filter((e) => e.deletedAt).length])}</summary>
            {restoreError && <p role="alert" className="error">{restoreError}</p>}
            <ul className="list">{snap.expenses.filter((e) => e.deletedAt).map((e) => (
              <li key={e.expenseId}>{e.description} · {money(e.convertedGroupAmountMinor)} <button type="button" className="btn secondary" onClick={() => void restore(e)}>{t('Restore')}</button></li>
            ))}</ul>
          </details>
        )}
      </section>
    </div>
  );
}
