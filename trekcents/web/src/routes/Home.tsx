import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { PINNED_CURRENCIES, allCurrencyCodes } from '../../../src/domain/currencies';
import { useSession } from '../auth/session';
import { createGroup, loadGroups, type GroupSummary } from '../groups/api';
import { t, useLanguage } from '../i18n';

const POLL_MS = 30_000;
const CURRENCIES = [...PINNED_CURRENCIES, ...allCurrencyCodes().filter((c) => !(PINNED_CURRENCIES as readonly string[]).includes(c))];

function GroupRow({ g }: { g: GroupSummary }) {
  return (
    <li className="card stack">
      <strong><Link to={`/groups/${encodeURIComponent(g.groupId)}`}>{g.group.name}</Link></strong>
      <span>{t('{0} people', [g.members])} · {g.role}</span>
    </li>
  );
}

function CreateGroup({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState('');
  const [yourName, setYourName] = useState('');
  const [currency, setCurrency] = useState<string>(CURRENCIES[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try { await createGroup({ name: name.trim(), currency, yourName: yourName.trim() }); setName(''); onCreated(); }
    catch { setError(t('Could not create the group. Check the details and try again.')); }
    finally { setBusy(false); }
  };
  return (
    <form className="card stack full" onSubmit={submit}>
      <h2>{t('Create a group')}</h2>
      {error && <p role="alert" className="error">{error}</p>}
      <label className="field">{t('Group name')}
        <input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">{t('Your name in this group')}
        <input required maxLength={40} value={yourName} onChange={(e) => setYourName(e.target.value)} />
      </label>
      <label className="field">{t('Currency')}
        <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
          {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </label>
      <button className="btn" type="submit" disabled={busy || !name.trim() || !yourName.trim()}>{t('Create group')}</button>
    </form>
  );
}

export function Home() {
  useLanguage();
  const { state, signOut } = useSession();
  const [groups, setGroups] = useState<GroupSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const signedIn = state.status === 'in';

  const reload = useCallback(async () => {
    try { setGroups(await loadGroups()); setFailed(false); } catch { setFailed(true); }
  }, []);

  // Home polls every 30 s, and straight away on focus or reconnect.
  useEffect(() => {
    if (!signedIn) return;
    void reload();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void reload(); }, POLL_MS);
    const now = () => void reload();
    addEventListener('focus', now); addEventListener('online', now);
    return () => { clearInterval(timer); removeEventListener('focus', now); removeEventListener('online', now); };
  }, [signedIn, reload]);

  if (state.status === 'loading') return <p aria-live="polite">{t('Loading…')}</p>;
  if (state.status === 'out') {
    return (
      <section className="card stack">
        <h1>{t('Your groups')}</h1>
        <p>{t('Your groups will appear here once you sign in.')}</p>
        <Link className="btn" to="/sign-in">{t('Sign in')}</Link>
      </section>
    );
  }

  const live = (groups ?? []).filter((g) => !g.group.archivedAt);
  const archived = (groups ?? []).filter((g) => g.group.archivedAt);
  const byCurrency = new Map<string, GroupSummary[]>();
  for (const g of live) byCurrency.set(g.group.groupCurrencyCode, [...(byCurrency.get(g.group.groupCurrencyCode) ?? []), g]);

  return (
    <div className="stack full">
      <section className="card stack full">
        <h1>{t('Your groups')}</h1>
        <p>{t('Signed in as {0}', [state.session.email ?? state.session.uid])}</p>
        {failed && <p role="alert" className="error">{t('Could not load your groups. Showing what was last loaded.')}</p>}
        {groups === null && !failed && <p aria-live="polite">{t('Loading…')}</p>}
        {groups !== null && groups.length === 0 && <p>{t('You are not in any groups yet. Create one, or open an invite link.')}</p>}
        {[...byCurrency].map(([code, list]) => (
          <section key={code} className="stack full" aria-label={code}>
            <h2>{code}</h2>
            <ul className="stack full list">{list.map((g) => <GroupRow key={g.groupId} g={g} />)}</ul>
          </section>
        ))}
        {archived.length > 0 && (
          <details className="full">
            <summary>{t('Archived groups ({0})', [archived.length])}</summary>
            <ul className="stack full list">{archived.map((g) => <GroupRow key={g.groupId} g={g} />)}</ul>
          </details>
        )}
        <Link className="btn secondary" to="/link">{t('Link my phone')}</Link>
        {signOutError && <p role="alert" className="error">{t('Could not sign out. Check your connection and try again.')}</p>}
        <button type="button" className="btn secondary" disabled={signingOut} onClick={() => {
          setSigningOut(true); setSignOutError(false);
          void signOut().catch(() => setSignOutError(true)).finally(() => setSigningOut(false));
        }}>{t('Sign out')}</button>
      </section>
      <CreateGroup onCreated={() => void reload()} />
    </div>
  );
}
