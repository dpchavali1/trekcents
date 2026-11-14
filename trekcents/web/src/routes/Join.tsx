import { useEffect, useState } from 'react';
import { SessionUnavailable } from '../auth/Unavailable';
import { Link, useNavigate, useParams } from 'react-router';
import type { ParticipantDoc } from '../../../src/domain/schema';
import type { ApiError } from '../auth/api';
import { SIGN_IN_REQUIRED } from './EmailSignIn';
import { useSession } from '../auth/session';
import { INVITE_TOKEN, clearInvite, inviteGroupName, linkSelf, loadParticipants, previewInvite, redeemInvite, stashInvite, type InvitePreview } from '../groups/api';
import { t, useLanguage } from '../i18n';

// The token is read only to call the API. It is never rendered, logged or put in the title, and every
// failure shows the same message so a link reveals nothing about why it does not work.
type Step =
  | { name: 'preview' }
  | { name: 'ready'; preview: InvitePreview }
  | { name: 'people'; groupId: string }
  | { name: 'pending'; personName: string }
  | { name: 'who'; groupId: string; people: ParticipantDoc[] };

function Shell({ children }: { children: React.ReactNode }) {
  return <section className="card stack"><h1>{t('Join a group')}</h1>{children}</section>;
}

// Phone users have a different web account until they link; this says how, before they join under the wrong one.
function LinkHint({ onLink }: { onLink?: () => void }) {
  return (
    <div className="stack">
      <p><strong>{t('Already use MoniSplit on your phone?')}</strong> {t('Link it so your phone groups and this invite end up under one account.')}</p>
      <p>{t('On your phone, open Settings, then "Use MoniSplit on the web", and enter the 8-digit code it shows.')}</p>
      {onLink && <button type="button" className="btn secondary" onClick={onLink}>{t('Link my phone')}</button>}
    </div>
  );
}

function Invalid() {
  return <Shell><p role="alert">{t('This invite link is not valid. Ask the person who sent it for a new one.')}</p><Link className="btn" to="/">{t('Go home')}</Link></Shell>;
}

export function Join() {
  const { token = '' } = useParams();
  const { state } = useSession();
  return <JoinView key={`${state.status === 'in' ? state.session.uid : 'anonymous'}:${token}`} token={token} />;
}

function JoinView({ token }: { token: string }) {
  useLanguage();
  const { state } = useSession();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>({ name: 'preview' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(!INVITE_TOKEN.test(token));
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const signedIn = state.status === 'in';
  const signedOut = state.status === 'out';
  // Signed out: the group's name before the email step (design review DR-5). A failure keeps the generic text; it
  // doesn't mark the link invalid, since a member's own expired link still opens their group after sign-in.
  const [groupName, setGroupName] = useState<string | null>(null);
  useEffect(() => {
    if (!signedOut || invalid) return;
    let live = true;
    inviteGroupName(token).then((name) => { if (live) setGroupName(name); }, () => {});
    return () => { live = false; };
  }, [signedOut, invalid, token]);

  useEffect(() => {
    if (!signedIn || invalid) return;
    let live = true;
    previewInvite(token).then((p) => { if (live) { setError(null); setStep({ name: 'ready', preview: p }); } })
      .catch((e: ApiError) => {
        if (!live) return;
        if (e.status === 401) return; // the session provider shows the sign-in step
        if (e.status === 429) setError(t('Too many tries. Wait a while and try again.'));
        else if (!e.status || e.status >= 500) setError(t('Could not open this invite. Check your connection and try again.'));
        else { clearInvite(); setInvalid(true); }
      });
    return () => { live = false; };
  }, [signedIn, invalid, token, previewAttempt]);

  // Leaves the token URL for good: Back must not return to the invite.
  const finish = () => { clearInvite(); navigate('/', { replace: true }); };

  const choosePeople = async (groupId: string) => {
    setBusy(true); setError(null);
    try {
      const people = (await loadParticipants(groupId)).filter((p) => p.isActive && !p.claimedByUid);
      if (people.length === 0) finish(); else setStep({ name: 'who', groupId, people });
    } catch {
      setError(t('Something went wrong. Please try again.'));
    } finally { setBusy(false); }
  };

  const join = async () => {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const res = await redeemInvite(token);
      clearInvite();
      // A link made for one person links the joiner to them straight away. Nothing left to choose.
      if (res.linkedParticipantId) { finish(); return; }
      setStep({ name: 'people', groupId: res.groupId });
      await choosePeople(res.groupId);
    } catch (e) {
      if ((e as ApiError).status === 401) return; // the session provider shows the sign-in step
      if ((e as ApiError).status === 429) setError(t('Too many tries. Wait a while and try again.'));
      else if ((e as ApiError).code === 'ACCESS_REVOKED') setError(t('Your access to this group was removed.'));
      else if ((e as ApiError).code === 'SIGN_IN_REQUIRED') setError(t(SIGN_IN_REQUIRED));
      else if ((e as ApiError).code === 'PARTICIPANT_CLAIMED') setError(t('That person was already taken. Ask the person who invited you for a new link.'));
      else if (!(e as ApiError).status || (e as ApiError).status >= 500) setError(t('Could not open this invite. Check your connection and try again.'));
      else { clearInvite(); setInvalid(true); }
    } finally { setBusy(false); }
  };

  const claim = async (groupId: string, participantId: string, personName: string) => {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const r = await linkSelf(groupId, participantId);
      if (r?.doc?.pendingParticipantId) { clearInvite(); setStep({ name: 'pending', personName }); } else finish();
    }
    catch (e) { setError((e as ApiError).code === 'PARTICIPANT_CLAIMED' ? t('Someone else already chose that person.') : t('Something went wrong. Please try again.')); }
    finally { setBusy(false); }
  };

  if (invalid) return <Invalid />;
  if (state.status === 'loading') return <Shell><p aria-live="polite">{t('Loading…')}</p></Shell>;
  if (state.status === 'unavailable') return <Shell><SessionUnavailable /></Shell>;
  if (state.status === 'out') {
    return (
      <Shell>
        {groupName
          ? <><p><strong>{t("You're joining {0}", [groupName])}</strong></p><p>{t('Sign in with your email to join. New to MoniSplit? This creates your account.')}</p></>
          : <p>{t('You were invited to split expenses on MoniSplit. Sign in to see which group it is before you join.')}</p>}
        <button type="button" className="btn" onClick={() => { stashInvite(token); navigate('/sign-in'); }}>{t('Sign in to continue')}</button>
        <LinkHint />
      </Shell>
    );
  }
  const err = error && <p role="alert" className="error">{error}</p>;
  if (step.name === 'preview') return <Shell>{err}{error
    ? <button type="button" className="btn" onClick={() => { setError(null); setPreviewAttempt((n) => n + 1); }}>{t('Try again')}</button>
    : <p aria-live="polite">{t('Opening your invite…')}</p>}</Shell>;
  if (step.name === 'people') return <Shell>{err}{error
    ? <button type="button" className="btn" disabled={busy} onClick={() => void choosePeople(step.groupId)}>{t('Try again')}</button>
    : <p aria-live="polite">{t('Loading…')}</p>}</Shell>;
  if (step.name === 'pending') return <Shell><p role="status">{t('Waiting for the group owner to confirm you are {0}.', [step.personName])}</p><button type="button" className="btn" onClick={finish}>{t('Go home')}</button></Shell>;
  if (step.name === 'ready') {
    const p = step.preview;
    return (
      <Shell>
        {err}
        <p><strong>{p.groupName}</strong></p>
        {p.description && <p className="group-description">{p.description}</p>}
        <p>{p.invitedBy && `${t('{0} invited you.', [p.invitedBy])} `}{t('{0} people so far.', [p.peopleCount])}</p>
        {!p.alreadyMember && p.participantName && <p>{t('This link is for {0}. After you join, you are linked to them.', [p.participantName])}</p>}
        {p.alreadyMember
          ? <><p>{t('You are already in this group.')}</p><button type="button" className="btn" onClick={finish}>{t('Go home')}</button></>
          : <><button type="button" className="btn" disabled={busy} onClick={() => void join()}>{t('Join group')}</button><LinkHint onLink={() => { stashInvite(token); navigate('/link'); }} /></>}
      </Shell>
    );
  }
  return (
    <section className="card stack">
      <h1>{t('Which person are you?')}</h1>
      {err}
      <ul className="stack full list">
        {step.people.map((p) => (
          <li key={p.participantId}><button type="button" className="btn secondary full" disabled={busy} onClick={() => void claim(step.groupId, p.participantId, p.displayName)}>{p.displayName}</button></li>
        ))}
      </ul>
      <button type="button" className="link" onClick={finish}>{t('None of these')}</button>
    </section>
  );
}
