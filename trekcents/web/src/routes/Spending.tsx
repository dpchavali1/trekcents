import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { BUILT_IN_CATEGORIES } from '../../../src/domain/categories';
import { formatMoney } from '../../../src/domain/money';
import { personalSpending, type PersonalGroupInput } from '../../../src/domain/personalSpending';
import { SessionUnavailable } from '../auth/Unavailable';
import { useSession } from '../auth/session';
import { loadGroups } from '../groups/api';
import { GROUP_LOAD_CONCURRENCY, mapLimit } from '../groups/pool';
import { getStore } from '../groups/store';
import { t } from '../i18n';
import { useDocumentTitle } from '../components/useDocumentTitle';
import { Icon } from '../components/Icon';

const MONTHS_SHOWN = 6;
const monthLabel = (m: string) =>
  new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1, 1)).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });

interface Loaded {
  inputs: PersonalGroupInput[];
  failed: string[];
  /** Groups whose latest refresh failed, so their numbers are the last ones loaded: groupId → when that was. */
  stale: Map<string, { name: string; completedAt: number | null }>;
}

/** Hydrates every group this account is in (a few at a time; `signal` also cancels the group downloads) and returns what
 * the shared module needs; a group that fails to load is named, not summed, and one that could not refresh is summed but
 * marked stale. */
async function loadInputs(uid: string, signal: AbortSignal): Promise<Loaded> {
  const groups = await loadGroups(signal);
  const inputs: PersonalGroupInput[] = [];
  const failed: string[] = [];
  const stale: Loaded['stale'] = new Map();
  await mapLimit(groups, GROUP_LOAD_CONCURRENCY, async (g) => {
    const store = getStore(uid, g.groupId);
    try { await store.sync(signal); } catch { /* judged by the snapshot below */ }
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const s = store.getSnapshot();
    if (!s.group || (s.status !== 'COMPLETE' && s.status !== 'OFFLINE_STALE')) { failed.push(g.group.name); return; }
    if (s.status === 'OFFLINE_STALE') stale.set(g.groupId, { name: s.group.name, completedAt: s.completedAt });
    inputs.push({
      groupId: g.groupId,
      name: s.group.name,
      currencyCode: s.group.groupCurrencyCode,
      accountingStartDate: s.group.accountingStartDate,
      myParticipantId: s.participants.find((p) => p.claimedByUid === uid)?.participantId ?? null,
      participants: s.participants,
      // A custom category's id is group-specific; its label lets the same name add up across groups.
      expenses: s.expenses.filter((e) => !e.deletedAt),
      categoryLabels: new Map(s.categories.map((c) => [c.categoryId, c.label])),
    });
  }, signal);
  return { inputs, failed, stale };
}

const timeLabel = (ms: number | null) => (ms === null ? '' : new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));

function Bars({ rows, money }: { rows: { key: string; label: string; minor: number }[]; money: (n: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.minor));
  return (
    <ul className="list cat-bars full">{rows.map((r) => (
      <li key={r.key}>
        <span className="cat-name">{r.label}</span>
        <span className="cat-amount">{money(r.minor)}</span>
        <span className="cat-track" aria-hidden="true"><span className="cat-fill" style={{ width: `${Math.max(2, Math.round((Math.max(0, r.minor) / max) * 100))}%` }} /></span>
      </li>
    ))}</ul>
  );
}

export function Spending() {
  useDocumentTitle(t('My spending'));
  const { state } = useSession();
  const uid = state.status === 'in' ? state.session.uid : null;
  if (state.status === 'loading') return <p aria-live="polite">{t('Loading…')}</p>;
  if (state.status === 'unavailable') return <SessionUnavailable />;
  if (!uid) {
    return (
      <section className="card stack">
        <p>{t('Sign in to see your spending.')}</p>
        <Link className="btn" to="/sign-in">{t('Sign in')}</Link>
      </section>
    );
  }
  return <SpendingView key={uid} uid={uid} />;
}

function SpendingView({ uid }: { uid: string }) {
  const [loaded, setLoaded] = useState<Loaded | 'error' | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef<AbortController | null>(null);
  // One load at a time: a newer one (Try again, focus, reconnect) cancels the older, and a cancelled or unmounted
  // load (this view is keyed by uid, so a new account remounts it) never writes its result.
  const load = useCallback(() => {
    running.current?.abort();
    const ctl = new AbortController();
    running.current = ctl;
    setBusy(true);
    loadInputs(uid, ctl.signal).then(
      (r) => { if (!ctl.signal.aborted) setLoaded(r); },
      () => {
        if (ctl.signal.aborted) return;
        // Keep what was shown, but every group in it is now only as fresh as its last load.
        setLoaded((prev) => (prev && prev !== 'error'
          ? { ...prev, stale: new Map(prev.inputs.map((i) => [i.groupId, prev.stale.get(i.groupId) ?? { name: i.name, completedAt: getStore(uid, i.groupId).lastCompletedAt }])) }
          : 'error'));
      },
    ).finally(() => { if (!ctl.signal.aborted) setBusy(false); });
  }, [uid]);
  useEffect(() => {
    load();
    window.addEventListener('online', load);
    window.addEventListener('focus', load);
    return () => { running.current?.abort(); window.removeEventListener('online', load); window.removeEventListener('focus', load); };
  }, [load]);
  const result = useMemo(() => (loaded && loaded !== 'error' ? personalSpending(loaded.inputs) : null), [loaded]);
  const categoryLabel = (id: string) => { const b = BUILT_IN_CATEGORIES.find((c) => c.id === id); return b ? b.label : id; };
  const failed = loaded && loaded !== 'error' ? loaded.failed : [];
  const stale = loaded && loaded !== 'error' ? loaded.stale : new Map<string, { name: string; completedAt: number | null }>();
  const skipped = [...(result?.skipped ?? []), ...failed];
  const staleName = (groupId: string, name: string) => {
    const s = stale.get(groupId);
    return s ? `${name} · ${s.completedAt === null ? t('Offline') : t('Updated {0}', [timeLabel(s.completedAt)])}` : name;
  };
  const retry = <button type="button" className="btn secondary" disabled={busy} onClick={load}>{t('Try again')}</button>;

  return (
    <div className="stack">
      <h1>{t('My spending')}</h1>
      <p>{t('Your own share of every group, not what the groups spent in total.')}</p>
      {loaded === null && <div role="status" aria-label={t('Loading…')} className="skeleton-list"><span className="skeleton row" /><span className="skeleton row" /></div>}
      {loaded === 'error' && <div className="stack"><p role="alert">{t("Couldn't load your groups. Try again.")}</p>{retry}</div>}
      {stale.size > 0 && (
        <div className="notice row warn" role="status">
          <Icon name="alert" size={16} />
          <p>{t("Some groups couldn't refresh, so their numbers may be out of date: {0}", [[...stale].map(([id, s]) => staleName(id, s.name)).join(', ')])}</p>
          {retry}
        </div>
      )}
      {stale.size === 0 && failed.length > 0 && retry}
      {result && result.currencies.length === 0 && <p>{t('Nothing yet. Your share shows up here once you are in a group with expenses.')}</p>}
      {result?.currencies.map((c) => {
        const money = (n: number) => formatMoney(n, c.currencyCode);
        return (
          <section key={c.currencyCode} className="card stack" aria-label={c.currencyCode}>
            <p><small>{c.currencyCode}</small><br /><strong>{money(c.totalMinor)}</strong>
              {c.byGroup.some((x) => stale.has(x.groupId)) && <><br /><small className="chip warn"><Icon name="cloud-off" size={14} /> {t("Includes numbers that couldn't be refreshed")}</small></>}</p>
            <h2 className="section">{t('By month')}</h2>
            <Bars money={money} rows={c.byMonth.slice(-MONTHS_SHOWN).map((m) => ({ key: m.month, label: monthLabel(m.month), minor: m.minor }))} />
            <h2 className="section">{t('By category')}</h2>
            <Bars money={money} rows={c.byCategory.map((x) => ({ key: x.categoryId, label: categoryLabel(x.categoryId), minor: x.minor }))} />
            <h2 className="section">{t('By group')}</h2>
            <Bars money={money} rows={c.byGroup.map((x) => ({ key: x.groupId, label: staleName(x.groupId, x.name), minor: x.minor }))} />
          </section>
        );
      })}
      {skipped.length > 0 && <p role="status">{t("Left out because their numbers couldn't be read: {0}", [skipped.join(', ')])}</p>}
      <Link className="link" to="/">{t('Back to groups')}</Link>
    </div>
  );
}
