import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { SessionUnavailable } from '../auth/Unavailable';
import { Link } from 'react-router';
import { PINNED_CURRENCIES, allCurrencyCodes } from '../../../src/domain/currencies';
import { useSession } from '../auth/session';
import { DeleteAccount } from './DeleteAccount';
import { EmailSignIn, SIGN_IN_REQUIRED } from './EmailSignIn';
import type { ApiError, SessionInfo } from '../auth/api';
import { recalledVotes } from '../groups/membership';
import { prepareCreateGroup, loadGroups, type GroupSummary } from '../groups/api';
import { roleLabel, t, useLanguage } from '../i18n';
import { Highlights } from './Highlights';
import { WhatsNew } from '../components/WhatsNew';
import { call } from '../auth/api';

const POLL_MS = 30_000;
const CURRENCIES = [...PINNED_CURRENCIES, ...allCurrencyCodes().filter((c) => !(PINNED_CURRENCIES as readonly string[]).includes(c))];

/** "Signed in with Google as a@b.co" when the account has exactly one sign-in method; otherwise the neutral wording. */
function signedInAs(s: SessionInfo): string {
  const who = s.email ?? s.uid;
  const p = s.methods?.providers ?? [];
  if (p.length === 1 && p[0] === 'google') return t('Signed in with Google as {0}', [who]);
  if (p.length === 1 && p[0] === 'email') return t('Signed in with an email code as {0}', [who]);
  return t('Signed in as {0}', [who]);
}

function GroupRow({ g }: { g: GroupSummary }) {
  return (
    <li className="group-row">
      <Link className="group-link" to={`/groups/${encodeURIComponent(g.groupId)}`}>
        <span className="group-avatar" aria-hidden="true">{g.group.name.trim().slice(0, 1).toLocaleUpperCase()}</span>
        <span className="group-row-copy"><strong>{g.group.name}</strong><small>{t('{0} people', [g.members])} · {roleLabel(g.role)}</small></span>
        {recalledVotes(g.groupId) > 0 && <span className="badge" aria-label={t('{0} waiting for your vote', [recalledVotes(g.groupId)])}>{recalledVotes(g.groupId)}</span>}
        <span className="group-arrow" aria-hidden="true">→</span>
      </Link>
    </li>
  );
}

/** Account-wide name: a default for "your name" when creating a group. It never renames you inside a group. */
function ProfileName({ onSaved }: { onSaved: (name: string) => void }) {
  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  useEffect(() => {
    let live = true;
    call<{ displayName: string | null }>('v2GetProfile', {}).then((r) => { if (live) { setSaved(r.displayName); setDraft(r.displayName ?? ''); onSaved(r.displayName ?? ''); } }).catch(() => {});
    return () => { live = false; };
  }, [onSaved]);
  const save = async (ev: FormEvent) => {
    ev.preventDefault();
    setState('saving');
    try {
      const r = await call<{ displayName: string | null }>('v2SetProfile', { displayName: draft.trim() });
      setSaved(r.displayName); setDraft(r.displayName ?? ''); onSaved(r.displayName ?? ''); setState('saved');
    } catch { setState('failed'); }
  };
  return (
    <form className="stack" onSubmit={(e) => void save(e)}>
      <label className="field">{t('Your name')}
        <input maxLength={40} value={draft} onChange={(e) => { setDraft(e.target.value); setState('idle'); }} />
      </label>
      <small>{t("Used as your name when you create or join a group. Changing it doesn't rename you in groups you're already in.")}</small>
      <button type="submit" className="btn secondary" disabled={state === 'saving' || draft.trim() === (saved ?? '')}>{t('Save name')}</button>
      {state === 'saved' && <small role="status">{t('Saved.')}</small>}
      {state === 'failed' && <p role="alert" className="error">{t("Couldn't save. Check your connection.")}</p>}
    </form>
  );
}

function CreateGroup({ onCreated, defaultName = '' }: { onCreated: () => void; defaultName?: string }) {
  const [name, setName] = useState('');
  const [yourName, setYourName] = useState(defaultName);
  // The profile name arrives after first render; fill it in only while the field is still empty.
  useEffect(() => { if (defaultName) setYourName((v) => v || defaultName); }, [defaultName]);
  const [currency, setCurrency] = useState<string>(CURRENCIES[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef<{ key: string; send: () => Promise<unknown> } | null>(null);
  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    const input = { name: name.trim(), currency, yourName: yourName.trim() };
    const key = JSON.stringify(input);
    if (attempt.current?.key !== key) attempt.current = { key, send: prepareCreateGroup(input) };
    try { await attempt.current.send(); attempt.current = null; setName(''); onCreated(); }
    catch (e) {
      setError((e as ApiError).code === 'SIGN_IN_REQUIRED' ? t(SIGN_IN_REQUIRED) : t('Could not create the group. Check the details and try again.'));
    }
    finally { setBusy(false); }
  };
  return (
    <form className="card stack full create-card" onSubmit={submit}>
      <span className="eyebrow">{t('Start here')}</span>
      <h2>{t('Create a group')}</h2>
      <p>{t('Give your trip or shared space a name. You can add people and expenses next.')}</p>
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
      <button className="btn full" type="submit" disabled={busy || !name.trim() || !yourName.trim()}>{t('Create group')} <span aria-hidden="true">→</span></button>
    </form>
  );
}

export function Home() {
  const { state } = useSession();
  return <HomeView key={state.status === 'in' ? state.session.uid : state.status} />;
}

function HomeView() {
  useLanguage();
  const { state, signOut } = useSession();
  const [groups, setGroups] = useState<GroupSummary[] | null>(null);
  const [profileName, setProfileName] = useState('');
  const [failed, setFailed] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const signedIn = state.status === 'in';
  const elsewhere = state.status === 'in' && state.session.emailAccountElsewhere === true;

  // Only the latest read may update state: a slow earlier read must not overwrite it, or outlive this page.
  const latest = useRef(0);
  const inflight = useRef<AbortController | null>(null);
  const reload = useCallback(async () => {
    const mine = ++latest.current;
    inflight.current?.abort();
    const ctl = inflight.current = new AbortController();
    try { const g = await loadGroups(ctl.signal); if (mine === latest.current) { setGroups(g); setFailed(false); } } catch { if (mine === latest.current) setFailed(true); }
  }, []);

  // Home polls every 30 s, and straight away on focus or reconnect.
  useEffect(() => {
    if (!signedIn) return;
    void reload();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void reload(); }, POLL_MS);
    const now = () => void reload();
    addEventListener('focus', now); addEventListener('online', now);
    return () => { latest.current++; inflight.current?.abort(); clearInterval(timer); removeEventListener('focus', now); removeEventListener('online', now); };
  }, [signedIn, reload]);

  if (state.status === 'loading') return <p aria-live="polite">{t('Loading…')}</p>;
  if (state.status === 'unavailable') return <SessionUnavailable />;
  if (state.status === 'out') {
    return (
      <>
      <div className="welcome-layout">
        <section className="welcome-hero stack">
          <span className="eyebrow">{t('Shared expenses, made simple')}</span>
          <h1>{t('Spend together. Settle clearly.')}</h1>
          <p>{t('Keep every shared expense in one calm place, from the first payment to the final settle up.')}</p>
          <Link className="btn" to="/sign-in">{t('Sign in to get started')} <span aria-hidden="true">→</span></Link>
        </section>
        <section className="welcome-steps card stack" aria-label={t('How it works')}>
          <span className="eyebrow">{t('How it works')}</span>
          <ol className="steps-list">
            <li><span>01</span><div><strong>{t('Create a group')}</strong><p>{t('Bring your trip or shared home together.')}</p></div></li>
            <li><span>02</span><div><strong>{t('Add expense')}</strong><p>{t('Record who paid and who shares the cost.')}</p></div></li>
            <li><span>03</span><div><strong>{t('Settle up')}</strong><p>{t('See a clear plan for paying each other back.')}</p></div></li>
          </ol>
        </section>
      </div>
      <Highlights />
      </>
    );
  }

  const live = (groups ?? []).filter((g) => !g.group.archivedAt);
  const archived = (groups ?? []).filter((g) => g.group.archivedAt);
  const byCurrency = new Map<string, GroupSummary[]>();
  for (const g of live) byCurrency.set(g.group.groupCurrencyCode, [...(byCurrency.get(g.group.groupCurrencyCode) ?? []), g]);

  return (
    <div className={`home-layout full${groups?.length === 0 ? ' is-empty' : ''}`}>
      <div className="home-main stack full">
        {elsewhere && (
          <div className="notice" role="note">
            <p>{t('This address also has a separate account that signs in with an email code. If your groups are missing, they are on that account.')}</p>
            <button type="button" className="btn secondary" onClick={() => void signOut().catch(() => setSignOutError(true))}>{t('Sign out to use the email code')}</button>
          </div>
        )}
        {!elsewhere && groups?.length === 0 && (
          <div className="notice" role="note">
            <p>{t('Expecting groups you already have? You may have signed in with a different method last time (Google or an email code). Sign out and try the other one.')}</p>
          </div>
        )}
        <WhatsNew />
        <div className="page-heading stack">
          <span className="eyebrow">{t('Your space')}</span>
          <h1>{t('Your groups')}</h1>
          <p>{t('Choose a group to see balances and add expenses.')}</p>
        </div>
        <section className="card stack full groups-card">
          {failed && <p role="alert" className="error">{t('Could not load your groups. Showing what was last loaded.')}</p>}
          {groups === null && !failed && <p aria-live="polite">{t('Loading…')}</p>}
          {groups !== null && groups.length === 0 && <div className="empty-state"><span aria-hidden="true">✦</span><h2>{t('Your first group starts here')}</h2><p>{t('Create a group for a trip, home, or any expense you share.')}</p></div>}
          {[...byCurrency].map(([code, list]) => (
            <section key={code} className="stack full" aria-label={code}>
              <h2>{code}</h2>
              <ul className="group-list full">{list.map((g) => <GroupRow key={g.groupId} g={g} />)}</ul>
            </section>
          ))}
          {archived.length > 0 && (
            <details className="full">
              <summary>{t('Archived groups ({0})', [archived.length])}</summary>
              <ul className="group-list full">{archived.map((g) => <GroupRow key={g.groupId} g={g} />)}</ul>
            </details>
          )}
        </section>
        <section className="account-bar full">
          <span>{signedInAs(state.session)}</span>
          {/* The server refuses link/recovery codes for an account with email sign-in; it signs in with that address instead. */}
          <div className="account-actions">{!state.session.methods?.providers.includes('email') && <><Link className="link" to="/link">{t('Link my phone')}</Link>
            <Link className="link" to="/recover">{t('Recover on a new phone')}</Link></>}
            <button type="button" className="link" disabled={signingOut} onClick={() => {
              setSigningOut(true); setSignOutError(false);
              void signOut().catch(() => setSignOutError(true)).finally(() => setSigningOut(false));
            }}>{t('Sign out')}</button></div>
          {state.session.methods && <EmailSignIn methods={state.session.methods} />}
          <ProfileName onSaved={setProfileName} />
          <DeleteAccount />
          {signOutError && <p role="alert" className="error">{t('Could not sign out. Check your connection and try again.')}</p>}
        </section>
      </div>
      <aside className="home-aside"><CreateGroup onCreated={() => void reload()} defaultName={profileName} /></aside>
    </div>
  );
}
