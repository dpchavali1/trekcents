import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { SessionUnavailable } from '../auth/Unavailable';
import { Link, useLocation, useNavigate } from 'react-router';
import { PINNED_CURRENCIES, allCurrencyCodes } from '../../../src/domain/currencies';
import { APP_STORE_LIVE, MONISPLIT_COPY } from '../../../src/brand';
import { LIMITS } from '../../../src/domain/groupCommands';
import { descriptionProblem } from './EditDescription';
import { GROUP_PURPOSES, nameForPurpose, purposeExample, type GroupPurpose } from '../../../src/domain/groupPurposes';
import { useSession } from '../auth/session';
import { SIGN_IN_REQUIRED } from './EmailSignIn';
import type { ApiError } from '../auth/api';
import { recalledVotes } from '../groups/membership';
import { prepareCreateGroup, loadGroups, type GroupSummary } from '../groups/api';
import { roleLabel, t, useLanguage } from '../i18n';
import { Highlights } from './Highlights';
import { PromoVideo } from '../components/PromoVideo';
import { WhatsNew } from '../components/WhatsNew';
import { call } from '../auth/api';
import { pinnedFirst, readPins, setPinned } from '../groups/localPrefs';
import { groupListEpoch, holdGroupList, recallGroupList } from '../groups/groupListMemory';
import { Icon } from '../components/Icon';
import { useOnline } from '../components/useOnline';

const POLL_MS = 30_000;
const CURRENCIES = [...PINNED_CURRENCIES, ...allCurrencyCodes().filter((c) => !(PINNED_CURRENCIES as readonly string[]).includes(c))];

function GroupRow({ g, pinned, onPin }: { g: GroupSummary; pinned?: boolean; onPin?: (pin: boolean) => void }) {
  return (
    <li className="group-row group-row-pin">
      <Link className="group-link" to={`/groups/${encodeURIComponent(g.groupId)}`}>
        <span className="group-avatar" aria-hidden="true">{g.group.name.trim().slice(0, 1).toLocaleUpperCase()}</span>
        <span className="group-row-copy"><strong>{g.group.name}</strong>{pinned && <small className="pinned-label">{t('Pinned')}</small>}<small>{t('{0} people', [g.members])} · {roleLabel(g.role)} · {g.group.groupCurrencyCode}</small></span>
        {recalledVotes(g.groupId) > 0 && <span className="badge" aria-label={t('{0} waiting for your vote', [recalledVotes(g.groupId)])}>{recalledVotes(g.groupId)}</span>}
        <span className="group-arrow" aria-hidden="true"><Icon name="chevron" /></span>
      </Link>
      {onPin && <button type="button" className="btn secondary" aria-pressed={!!pinned} aria-label={pinned ? t('Unpin {0}', [g.group.name]) : t('Pin {0}', [g.group.name])} onClick={() => onPin(!pinned)}>{pinned ? t('Unpin from top') : t('Pin to top')}</button>}
    </li>
  );
}

function CreateGroup({ onCreated, defaultName = '', collapsed, focusKey, firstGroup }: { onCreated: (groupId: string) => void; defaultName?: string; collapsed: boolean; focusKey: number; firstGroup: boolean }) {
  const [name, setName] = useState('');
  // Only suggests a name; the purpose is not saved anywhere.
  const [purpose, setPurpose] = useState<GroupPurpose | null>(null);
  const choosePurpose = (next: GroupPurpose) => {
    const to = purpose === next ? null : next;
    setName((n) => nameForPurpose(n, purpose ? t(purposeExample(purpose)) : null, to ? t(purposeExample(to)) : null));
    setPurpose(to);
  };
  const [yourName, setYourName] = useState(defaultName);
  // The profile name arrives after first render; fill it in only while the field is still empty.
  useEffect(() => { if (defaultName) setYourName((v) => v || defaultName); }, [defaultName]);
  const [currency, setCurrency] = useState<string>(CURRENCIES[0]);
  const [about, setAbout] = useState('');
  const aboutProblem = descriptionProblem(about);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focusKey > 0) nameRef.current?.focus(); }, [focusKey]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsEmail, setNeedsEmail] = useState(false);
  const attempt = useRef<{ key: string; send: (() => Promise<unknown>) & { groupId: string } } | null>(null);
  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (busy || aboutProblem) return;
    setBusy(true); setError(null);
    const input = { name: name.trim(), currency, yourName: yourName.trim(), description: about };
    const key = JSON.stringify(input);
    if (attempt.current?.key !== key) attempt.current = { key, send: prepareCreateGroup(input) };
    try { const { send } = attempt.current; const { groupId } = send; await send(); attempt.current = null; setName(''); setAbout(''); setPurpose(null); onCreated(groupId); }
    catch (e) {
      const needsEmail = (e as ApiError).code === 'SIGN_IN_REQUIRED';
      setError(needsEmail ? t(SIGN_IN_REQUIRED) : t('Could not create the group. Check the details and try again.'));
      setNeedsEmail(needsEmail);
    }
    finally { setBusy(false); }
  };
  return (
    <form id="create-group" className={`card stack full create-card${collapsed ? ' is-collapsed' : ''}`} onSubmit={submit}>
      {/* "Start here" only once the list has loaded and is empty: during a load it read as "your groups are gone". */}
      {firstGroup && <span className="eyebrow">{t('Start here')}</span>}
      <h2>{t('Create a group')}</h2>
      <p>{t('Give your group a name. You can add people and expenses next.')}</p>
      {error && <p role="alert" className="error">{error}</p>}
      {needsEmail && <Link className="link" to="/account">{t('Open your account')}</Link>}
      <div className="field" role="group" aria-labelledby="purpose-label">
        <span id="purpose-label">{t("What's it for?")}</span>
        <div className="help-chips purpose-chips">
          {GROUP_PURPOSES.map((p) => (
            <button key={p.id} type="button" className="help-chip" aria-pressed={purpose === p.id} onClick={() => choosePurpose(p.id)}>{t(p.label)}</button>
          ))}
        </div>
      </div>
      <label className="field">{t('Group name')}
        <input ref={nameRef} required maxLength={60} value={name} placeholder={t(purposeExample(purpose))} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">{t('What is this group for? (optional)')}
        <textarea value={about} rows={2} maxLength={LIMITS.description + 20} placeholder={t('For example: dates, place, or what it covers')}
          aria-invalid={aboutProblem ? true : undefined} aria-describedby={aboutProblem ? 'about-problem' : undefined} onChange={(e) => setAbout(e.target.value)} />
      </label>
      {aboutProblem && <p id="about-problem" role="alert" className="error">{aboutProblem}</p>}
      <label className="field">{t('Your name in this group')}
        <input required maxLength={40} value={yourName} aria-describedby="your-name-hint" onChange={(e) => setYourName(e.target.value)} />
      </label>
      <small id="your-name-hint">{t('This is how other people see you in this group.')}</small>
      <label className="field">{t('Currency')}
        <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
          {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </label>
      <button className="btn full" type="submit" disabled={busy || !name.trim() || !yourName.trim() || !!aboutProblem}>{t('Create group')} <Icon name="arrow-right" size={16} /></button>
    </form>
  );
}

export function Home() {
  const { state } = useSession();
  return <HomeView key={state.status === 'in' ? state.session.uid : state.status} />;
}

function HomeView() {
  useLanguage();
  const { state } = useSession();
  const uid = state.status === 'in' ? state.session.uid : '';
  // Coming back to Home in this tab shows the last list (with its time) while it refreshes, not a blank page.
  const [recalled] = useState(() => (uid ? recallGroupList(uid) : null));
  const [groups, setGroups] = useState<GroupSummary[] | null>(recalled?.groups ?? null);
  const navigate = useNavigate();
  // A result from the page that sent us here (a deleted group's page no longer exists to show it).
  const notice = (useLocation().state as { notice?: unknown } | null)?.notice;
  const [profileName, setProfileName] = useState('');
  const [failed, setFailed] = useState(false);
  // Updated only after a successful group-list response; unsuccessful/aborted reads never advance freshness.
  const [lastLoadedAt, setLastLoadedAt] = useState<number | null>(recalled?.at ?? null);
  const online = useOnline();
  const [formOpen, setFormOpen] = useState(false);
  const [focusKey, setFocusKey] = useState(0);
  const signedIn = state.status === 'in';
  const [query, setQuery] = useState('');
  // Pins live in this browser, per signed-in account.
  const [pins, setPins] = useState<ReadonlySet<string>>(() => (state.status === 'in' ? readPins(state.session.uid) : new Set()));

  // Only the latest read may update state: a slow earlier read must not overwrite it, or outlive this page.
  const latest = useRef(0);
  const inflight = useRef<AbortController | null>(null);
  const reload = useCallback(async () => {
    const mine = ++latest.current;
    inflight.current?.abort();
    const ctl = inflight.current = new AbortController();
    const since = groupListEpoch();
    try {
      const g = await loadGroups(ctl.signal);
      if (mine === latest.current && !ctl.signal.aborted) { const at = Date.now(); setGroups(g); setFailed(false); setLastLoadedAt(at); holdGroupList(uid, g, at, since); }
    } catch { if (mine === latest.current) setFailed(true); }
  }, [uid]);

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
      {/* The tour is the hero visual: beside the pitch on wide screens, right under the headline on phones. */}
      <section className="video-hero">
        <div className="video-hero-head stack">
          <span className="eyebrow">{t(MONISPLIT_COPY.promise)}</span>
          <h1>{t(MONISPLIT_COPY.hero)}</h1>
        </div>
        <div className="video-hero-media"><PromoVideo /></div>
        <div className="video-hero-body stack">
          <p>{t('Scan a bill, or share a payment or screenshot, in the MoniSplit app. MoniSplit prepares the expense, and you decide what gets added.')}</p>
          <div className="hero-actions">
            <Link className="btn" to="/sign-in">{t('Sign in to get started')} <Icon name="arrow-right" size={16} /></Link>
            <a className="btn secondary" href="/get">{t('Get the app')}</a>
          </div>
          <p className="hero-price">{t('Free. No ads, no expense limits.')}</p>
          <p className="hero-platforms">{APP_STORE_LIVE ? t('On Android and iPhone, or right here on the web.') : t('On Android now, iPhone coming soon, or right here on the web.')}</p>
          <p className="hero-paste">{APP_STORE_LIVE ? t('On a computer? Paste the bank or UPI message into a group here on the web.') : t('On iPhone or a computer? Paste the bank or UPI message into a group here on the web.')} <Link to="/help#help-paste-web">{t('How pasting works')}</Link></p>
        </div>
      </section>
      <section className="brand-how stack" aria-labelledby="brand-how-title">
        <span className="eyebrow">{t('How MoniSplit feels different')}</span>
        <h2 id="brand-how-title">{t(MONISPLIT_COPY.payoff)}</h2>
        <ol className="brand-how-list">
          <li><span>01</span><div><strong>{t('Scan or share it')}</strong><p>{t('Snap the bill, or send a payment confirmation or screenshot to MoniSplit from your phone.')}</p></div></li>
          <li><span>02</span><div><strong>{t('Check it')}</strong><p>{t('Review the amount, group and split before anything is added.')}</p></div></li>
          <li><span>03</span><div><strong>{t('Split it')}</strong><p>{t('Everyone can see what they owe and settle with a clear record.')}</p></div></li>
        </ol>
      </section>
      <Highlights />
      </>
    );
  }

  const needle = query.trim().toLowerCase();
  // The description is not shown on cards, but search matches it too.
  const matches = (g: GroupSummary) => !needle || g.group.name.toLowerCase().includes(needle) || !!g.group.description?.toLowerCase().includes(needle);
  const activeAll = (groups ?? []).filter((g) => !g.group.archivedAt);
  const searchable = activeAll.length > 4;
  const live = pinnedFirst(activeAll.filter(matches), pins);
  const archived = (groups ?? []).filter((g) => g.group.archivedAt && matches(g));
  const onPin = (g: GroupSummary) => (pin: boolean) => setPins(setPinned(uid, g.groupId, pin));
  const empty = groups?.length === 0;
  // With groups the create form is a disclosure on phones (always shown on wide screens); with none it is open.
  const collapsed = !empty && !formOpen;
  const openForm = () => { setFormOpen((o) => !o); setFocusKey((k) => k + 1); };

  return (
    <div className="home-layout full">
      <div className="home-top stack full">
        {typeof notice === 'string' && <p className="notice" role="status">{notice}</p>}
        {empty && (
          <div className="notice" role="note">
            <p>{t('Expecting groups you already have? You may have signed in with a different email address last time. Sign out and try that one.')}</p>
          </div>
        )}
        <WhatsNew />
      </div>
      <div className="page-heading-row">
        <div className="page-heading stack">
          <span className="eyebrow">{t('Your space')}</span>
          <h1>{t('Your groups')}</h1>
          <p>{t('Choose a group to see balances and add expenses.')}</p>
          {groups !== null && (
            <small className="sync-line" aria-live="polite">
              {(!online || failed)
                ? t('Could not refresh. Showing the last loaded groups.')
                : lastLoadedAt !== null
                  ? t('Group list updated {0}', [new Date(lastLoadedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })])
                  : t('Loading…')}
            </small>
          )}
        </div>
        <button type="button" className="btn new-group-btn" aria-expanded={!collapsed} aria-controls="create-group" onClick={openForm}>
          <span aria-hidden="true">+</span> {t('New group')}
        </button>
      </div>
      <aside className="home-aside"><CreateGroup onCreated={(id) => navigate(`/groups/${encodeURIComponent(id)}`, { state: { created: true } })} defaultName={profileName} collapsed={collapsed} focusKey={focusKey} firstGroup={empty} /></aside>
      <section className="card stack full groups-card">
        {failed && (
          <div className="notice warn" role="alert">
            <p>{groups === null ? t('Could not load your groups. Check your connection and try again.') : t('Could not load your groups. Showing what was last loaded.')}</p>
            <button type="button" className="btn secondary" onClick={() => void reload()}>{t('Try again')}</button>
          </div>
        )}
        {/* Until the list has loaded, never the empty "create your first group" state: that read as "my groups are gone". */}
        {groups === null && !failed && (
          <div role="status" className="skeleton-list" aria-busy="true">
            <p className="skeleton-label">{t('Loading your groups…')}</p>
            <span className="skeleton row" aria-hidden="true" /><span className="skeleton row" aria-hidden="true" /><span className="skeleton row" aria-hidden="true" />
          </div>
        )}
        {empty && <div className="empty-state"><span aria-hidden="true"><Icon name="receipt" size={28} /></span><h2>{t('Your first group starts here')}</h2><p>{t('Create a group for a trip, home, or any expense you share.')}</p></div>}
        {searchable && (
          <label className="field">{t('Search groups')}
            <input type="search" value={query} placeholder={t('Group name')} autoCapitalize="none" autoCorrect="off" onChange={(e) => setQuery(e.target.value)} />
          </label>
        )}
        {searchable && needle && live.length === 0 && archived.length === 0 && <p role="status">{t('No groups match “{0}”.', [query.trim()])}</p>}
        {live.length > 0 && <ul className="group-list full">{live.map((g) => <GroupRow key={g.groupId} g={g} pinned={pins.has(g.groupId)} onPin={uid ? onPin(g) : undefined} />)}</ul>}
        {archived.length > 0 && (
          <details className="full">
            <summary>{t('Archived groups ({0})', [archived.length])}</summary>
            <ul className="group-list full">{archived.map((g) => <GroupRow key={g.groupId} g={g} />)}</ul>
          </details>
        )}
      </section>
      <div className="account-bar full">
        {uid && <Link className="link" to="/spending">{t('My spending')}</Link>}
        <Link className="link" to="/account">{t('Account settings')}</Link>
      </div>
    </div>
  );
}
