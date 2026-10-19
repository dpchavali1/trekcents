import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { BUILT_IN_CATEGORIES } from '../../../src/domain/categories';
import { formatMoney } from '../../../src/domain/money';
import { personalSpending, type PersonalGroupInput } from '../../../src/domain/personalSpending';
import { SessionUnavailable } from '../auth/Unavailable';
import { useSession } from '../auth/session';
import { loadGroups } from '../groups/api';
import { getStore } from '../groups/store';
import { t } from '../i18n';
import { useDocumentTitle } from '../components/useDocumentTitle';

const MONTHS_SHOWN = 6;
const monthLabel = (m: string) =>
  new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1, 1)).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Hydrates every group this account is in and returns what the shared module needs; a group that fails to load is named, not summed. */
async function loadInputs(uid: string, signal: AbortSignal): Promise<{ inputs: PersonalGroupInput[]; failed: string[] }> {
  const groups = await loadGroups(signal);
  const inputs: PersonalGroupInput[] = [];
  const failed: string[] = [];
  await Promise.all(groups.map(async (g) => {
    const store = getStore(uid, g.groupId);
    try { await store.sync(); } catch { /* judged by the snapshot below */ }
    const s = store.getSnapshot();
    if (!s.group || (s.status !== 'COMPLETE' && s.status !== 'OFFLINE_STALE')) { failed.push(g.group.name); return; }
    const custom = new Map(s.categories.map((c) => [c.categoryId, c.label]));
    inputs.push({
      groupId: g.groupId,
      name: s.group.name,
      currencyCode: s.group.groupCurrencyCode,
      accountingStartDate: s.group.accountingStartDate,
      myParticipantId: s.participants.find((p) => p.claimedByUid === uid)?.participantId ?? null,
      participants: s.participants,
      // A custom category's id is group-specific; its label lets the same name add up across groups.
      expenses: s.expenses.filter((e) => !e.deletedAt).map((e) => (e.categoryId && custom.has(e.categoryId) ? { ...e, categoryId: custom.get(e.categoryId) } : e)),
    });
  }));
  return { inputs, failed };
}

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
  const [loaded, setLoaded] = useState<{ inputs: PersonalGroupInput[]; failed: string[] } | 'error' | null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    loadInputs(uid, ctl.signal).then(setLoaded, () => { if (!ctl.signal.aborted) setLoaded('error'); });
    return () => ctl.abort();
  }, [uid]);
  const result = useMemo(() => (loaded && loaded !== 'error' ? personalSpending(loaded.inputs) : null), [loaded]);
  const categoryLabel = (id: string) => { const b = BUILT_IN_CATEGORIES.find((c) => c.id === id); return b ? b.label : id; };
  const skipped = [...(result?.skipped ?? []), ...(loaded && loaded !== 'error' ? loaded.failed : [])];

  return (
    <div className="stack">
      <h1>{t('My spending')}</h1>
      <p>{t('Your own share of every group, not what the groups spent in total.')}</p>
      {loaded === null && <div role="status" aria-label={t('Loading…')} className="skeleton-list"><span className="skeleton row" /><span className="skeleton row" /></div>}
      {loaded === 'error' && <p role="alert">{t("Couldn't load your groups. Try again.")}</p>}
      {result && result.currencies.length === 0 && <p>{t('Nothing yet. Your share shows up here once you are in a group with expenses.')}</p>}
      {result?.currencies.map((c) => {
        const money = (n: number) => formatMoney(n, c.currencyCode);
        return (
          <section key={c.currencyCode} className="card stack" aria-label={c.currencyCode}>
            <p><small>{c.currencyCode}</small><br /><strong>{money(c.totalMinor)}</strong></p>
            <h2 className="section">{t('By month')}</h2>
            <Bars money={money} rows={c.byMonth.slice(-MONTHS_SHOWN).map((m) => ({ key: m.month, label: monthLabel(m.month), minor: m.minor }))} />
            <h2 className="section">{t('By category')}</h2>
            <Bars money={money} rows={c.byCategory.map((x) => ({ key: x.categoryId, label: categoryLabel(x.categoryId), minor: x.minor }))} />
            <h2 className="section">{t('By group')}</h2>
            <Bars money={money} rows={c.byGroup.map((x) => ({ key: x.groupId, label: x.name, minor: x.minor }))} />
          </section>
        );
      })}
      {skipped.length > 0 && <p role="status">{t("Left out because their numbers couldn't be read: {0}", [skipped.join(', ')])}</p>}
      <Link className="link" to="/">{t('Back to groups')}</Link>
    </div>
  );
}
