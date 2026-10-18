import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { SessionUnavailable } from '../auth/Unavailable';
import { Link, Navigate, useNavigate } from 'react-router';
import { PINNED_CURRENCIES, allCurrencyCodes } from '../../../src/domain/currencies';
import { useSession } from '../auth/session';
import { SIGN_IN_REQUIRED } from './EmailSignIn';
import type { ApiError } from '../auth/api';
import { recalledVotes } from '../groups/membership';
import { prepareCreateGroup, loadGroups, type GroupSummary } from '../groups/api';
import { roleLabel, t, useLanguage } from '../i18n';
import { Highlights } from './Highlights';
import { WhatsNew } from '../components/WhatsNew';
import { call } from '../auth/api';
import { Icon } from '../components/Icon';
import { CaptureHeroDemo } from '../components/CaptureHeroDemo';

const POLL_MS = 30_000;
const CURRENCIES = [...PINNED_CURRENCIES, ...allCurrencyCodes().filter((c) => !(PINNED_CURRENCIES as readonly string[]).includes(c))];

function GroupRow({ g }: { g: GroupSummary }) {
  return (
    <li className="group-row">
      <Link className="group-link" to={`/groups/${encodeURIComponent(g.groupId)}`}>
        <span className="group-avatar" aria-hidden="true">{g.group.name.trim().slice(0, 1).toLocaleUpperCase()}</span>
        <span className="group-row-copy"><strong>{g.group.name}</strong><small>{t('{0} people', [g.members])} · {roleLabel(g.role)} · {g.group.groupCurrencyCode}</small></span>
        {recalledVotes(g.groupId) > 0 && <span className="badge" aria-label={t('{0} waiting for your vote', [recalledVotes(g.groupId)])}>{recalledVotes(g.groupId)}</span>}
        <span className="group-arrow" aria-hidden="true"><Icon name="chevron" /></span>
      </Link>
    </li>
  );
}

function CreateGroup({ onCreated, defaultName = '', collapsed, focusKey }: { onCreated: (groupId: string) => void; defaultName?: string; collapsed: boolean; focusKey: number }) {
  const [name, setName] = useState('');
  const [yourName, setYourName] = useState(defaultName);
  // The profile name arrives after first render; fill it in only while the field is still empty.
  useEffect(() => { if (defaultName) setYourName((v) => v || defaultName); }, [defaultName]);
  const [currency, setCurrency] = useState<string>(CURRENCIES[0]);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focusKey > 0) nameRef.current?.focus(); }, [focusKey]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsEmail, setNeedsEmail] = useState(false);
  const attempt = useRef<{ key: string; send: (() => Promise<unknown>) & { groupId: string } } | null>(null);
  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    const input = { name: name.trim(), currency, yourName: yourName.trim() };
    const key = JSON.stringify(input);
    if (attempt.current?.key !== key) attempt.current = { key, send: prepareCreateGroup(input) };
    try { const { send } = attempt.current; const { groupId } = send; await send(); attempt.current = null; setName(''); onCreated(groupId); }
    catch (e) {
      const needsEmail = (e as ApiError).code === 'SIGN_IN_REQUIRED';
      setError(needsEmail ? t(SIGN_IN_REQUIRED) : t('Could not create the group. Check the details and try again.'));
      setNeedsEmail(needsEmail);
    }
    finally { setBusy(false); }
  };
  return (
    <form id="create-group" className={`card stack full create-card${collapsed ? ' is-collapsed' : ''}`} onSubmit={submit}>
      <span className="eyebrow">{t('Start here')}</span>
      <h2>{t('Create a group')}</h2>
      <p>{t('Give your trip or shared space a name. You can add people and expenses next.')}</p>
      {error && <p role="alert" className="error">{error}</p>}
      {needsEmail && <Link className="link" to="/account">{t('Open your account')}</Link>}
      <label className="field">{t('Group name')}
        <input ref={nameRef} required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">{t('Your name in this group')}
        <input required maxLength={40} value={yourName} aria-describedby="your-name-hint" onChange={(e) => setYourName(e.target.value)} />
      </label>
      <small id="your-name-hint">{t('This is how other people see you in this group.')}</small>
      <label className="field">{t('Currency')}
        <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
          {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </label>
      <button className="btn full" type="submit" disabled={busy || !name.trim() || !yourName.trim()}>{t('Create group')} <Icon name="arrow-right" size={16} /></button>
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
  const navigate = useNavigate();
  const [profileName, setProfileName] = useState('');
  const [failed, setFailed] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [focusKey, setFocusKey] = useState(0);
  const [signOutError, setSignOutError] = useState(false);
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

  // The profile name is only a default for the "your name" field of the create form.
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    call<{ displayName: string | null }>('v2GetProfile', {}).then((r) => { if (live) setProfileName(r.displayName ?? ''); }).catch(() => {});
    return () => { live = false; };
  }, [signedIn]);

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
      <div className="welcome-layout brand-hero-layout">
        <section className="welcome-hero stack">
          <span className="eyebrow">{t('Shared expenses, without the work.')}</span>
          <h1>{t('Stop entering expenses. Just share them.')}</h1>
          <p>{t('Share a payment or screenshot to the MoniSplit app. MoniSplit prepares the expense, and you decide what gets added.')}</p>
          <div className="hero-actions">
            <Link className="btn" to="/sign-in">{t('Sign in to get started')} <Icon name="arrow-right" size={16} /></Link>
            <span>{t('Spend together. Settle clearly.')}</span>
          </div>
        </section>
        <CaptureHeroDemo />
      </div>
      <section className="brand-how stack" aria-labelledby="brand-how-title">
        <span className="eyebrow">{t('How MoniSplit feels different')}</span>
        <h2 id="brand-how-title">{t('Capture first. Review once. Settle clearly.')}</h2>
        <ol className="brand-how-list">
          <li><span>01</span><div><strong>{t('Share it')}</strong><p>{t('Send a payment confirmation or screenshot to MoniSplit from your phone.')}</p></div></li>
          <li><span>02</span><div><strong>{t('Check it')}</strong><p>{t('Review the amount, group and split before anything is added.')}</p></div></li>
          <li><span>03</span><div><strong>{t('Split it')}</strong><p>{t('Everyone can see what they owe and settle with a clear record.')}</p></div></li>
        </ol>
      </section>
      <Highlights />
      </>
    );
  }

  // Adding Google sign-in returns here with ?google=...; the result is shown on the Account page.
  const googleResult = (() => { try { return new URLSearchParams(window.location.search).get('google'); } catch { return null; } })();
  if (googleResult === 'in-use' || googleResult === 'error') return <Navigate to={`/account?google=${googleResult}`} replace />;

  const live = (groups ?? []).filter((g) => !g.group.archivedAt);
  const archived = (groups ?? []).filter((g) => g.group.archivedAt);
  const empty = groups?.length === 0;
  // With groups the create form is a disclosure on phones (always shown on wide screens); with none it is open.
  const collapsed = !empty && !formOpen;
  const openForm = () => { setFormOpen((o) => !o); setFocusKey((k) => k + 1); };

  return (
    <div className="home-layout full">
      <div className="home-top stack full">
        {elsewhere && (
          <div className="notice" role="note">
            <p>{t('This address also has a separate account that signs in with an email code. If your groups are missing, they are on that account.')}</p>
            <button type="button" className="btn secondary" onClick={() => void signOut().catch(() => setSignOutError(true))}>{t('Sign out to use the email code')}</button>
            {signOutError && <p role="alert" className="error">{t('Could not sign out. Check your connection and try again.')}</p>}
          </div>
        )}
        {!elsewhere && empty && (
          <div className="notice" role="note">
            <p>{t('Expecting groups you already have? You may have signed in with a different method last time (Google or an email code). Sign out and try the other one.')}</p>
          </div>
        )}
        <WhatsNew />
      </div>
      <div className="page-heading-row">
        <div className="page-heading stack">
          <span className="eyebrow">{t('Your space')}</span>
          <h1>{t('Your groups')}</h1>
          <p>{t('Choose a group to see balances and add expenses.')}</p>
        </div>
        <button type="button" className="btn new-group-btn" aria-expanded={!collapsed} aria-controls="create-group" onClick={openForm}>
          <span aria-hidden="true">+</span> {t('New group')}
        </button>
      </div>
      <aside className="home-aside"><CreateGroup onCreated={(id) => navigate(`/groups/${encodeURIComponent(id)}`, { state: { created: true } })} defaultName={profileName} collapsed={collapsed} focusKey={focusKey} /></aside>
      <section className="card stack full groups-card">
        {failed && (
          <div className="notice warn" role="alert">
            <p>{groups === null ? t('Could not load your groups.') : t('Could not load your groups. Showing what was last loaded.')}</p>
            <button type="button" className="btn secondary" onClick={() => void reload()}>{t('Try again')}</button>
          </div>
        )}
        {groups === null && !failed && <div role="status" aria-label={t('Loading…')} className="skeleton-list"><span className="skeleton row" /><span className="skeleton row" /><span className="skeleton row" /></div>}
        {empty && <div className="empty-state"><span aria-hidden="true"><Icon name="receipt" size={28} /></span><h2>{t('Your first group starts here')}</h2><p>{t('Create a group for a trip, home, or any expense you share.')}</p></div>}
        {live.length > 0 && <ul className="group-list full">{live.map((g) => <GroupRow key={g.groupId} g={g} />)}</ul>}
        {archived.length > 0 && (
          <details className="full">
            <summary>{t('Archived groups ({0})', [archived.length])}</summary>
            <ul className="group-list full">{archived.map((g) => <GroupRow key={g.groupId} g={g} />)}</ul>
          </details>
        )}
      </section>
      <div className="account-bar full">
        <Link className="link" to="/account">{t('Account settings')}</Link>
      </div>
    </div>
  );
}
