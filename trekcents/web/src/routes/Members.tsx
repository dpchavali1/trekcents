import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { ParticipantDoc } from '../../../src/domain/schema';
import { withParticipantLabels } from '../../../src/domain/participantLabels';
import { call } from '../auth/api';
import { linkSelf, newId } from '../groups/api';
import { roleLabel, t } from '../i18n';
import { formatMoney } from '../../../src/domain/money';
import { setApprovalRequired, transferOwnership, type RequestList } from '../groups/membership';
import { Requests } from './Requests';
import { Resolution } from './Resolution';
import { serverMessage } from './ExpenseDialog';
import { Icon } from '../components/Icon';
import { OfflineReason, offlineProps } from '../components/OfflineHint';
import { useOnline } from '../components/useOnline';

interface InviteInfo { inviteId: string; role: 'editor' | 'viewer'; mine: boolean; createdAt: number; expiresAt: number; maxUses: number; uses: number; revokedAt: number | null; participantName?: string | null }
interface MemberInfo { uid: string; role: string; joinedAt: number; linkedParticipantId: string | null; pendingParticipantId: string | null; pendingProposedBy?: string | null }
interface MemberList { claimApproval: boolean; members: MemberInfo[]; ownerParticipantIds?: string[] }

/**
 * Guided "add people, then invite" controls. Adding a person here only names them for splitting; an invite is what
 * lets a real account see and edit the group. Tokens are shown once and never stored.
 */
export function Members({ groupId, startDate, people: rawPeople, uid, canWrite, isOwner, currency = 'USD', balances = new Map(), totals = new Map(), onChanged, onVotes, onInvites }: {
  groupId: string; startDate: string; people: readonly ParticipantDoc[]; uid: string; canWrite: boolean; isOwner: boolean; currency?: string; balances?: ReadonlyMap<string, number>; totals?: ReadonlyMap<string, { paid: number; share: number }>; onChanged: () => void; onVotes?: (waiting: number) => void; onInvites?: (hasActive: boolean) => void;
}) {
  // Group-scoped labels tell two people with the same name apart; renaming still starts from the real name.
  const people = useMemo(() => withParticipantLabels(rawPeople), [rawPeople]);
  const [name, setName] = useState('');
  const [shareEarlier, setShareEarlier] = useState(true);
  const [joiningDay, setJoiningDay] = useState(startDate);
  const [busy, setBusy] = useState(false);
  const online = useOnline();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [role, setRole] = useState<'editor' | 'viewer'>('editor');
  const [link, setLink] = useState<{ url: string; inviteId: string } | null>(null);
  // Leaving / removing goes through a preview sheet; `leaving` is the member's uid.
  const [leaving, setLeaving] = useState<string | null>(null);
  const [makeOwner, setMakeOwner] = useState<string | null>(null);
  const [approvalRequired, setApprovalOn] = useState(false);
  const approvalChanging = useRef(false);
  const [reqKey, setReqKey] = useState(0);
  const isLeft = (p: ParticipantDoc) => !!p.leftDate;
  const balanceCue = (id: string) => {
    const b = balances.get(id);
    if (b === undefined) return null;
    return b === 0 ? t('settled') : b > 0 ? t('is owed {0}', [formatMoney(b, currency)]) : t('owes {0}', [formatMoney(-b, currency)]);
  };
  // One operationId per distinct name, reused on retry so a lost reply cannot add the person twice.
  const addOp = useRef<{ name: string; operationId: string; participantId: string } | null>(null);
  const [invites, setInvites] = useState<InviteInfo[] | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string; operationId: string } | null>(null);
  const linked = people.some((p) => p.claimedByUid === uid);
  // Owner-only trust controls: who is waiting, who is not linked yet, and whether claims need approval. A non-owner's
  // roster is just their own row, which carries any owner's proposal waiting for them to accept.
  const [roster, setRoster] = useState<MemberList | null>(null);
  const [inviteFor, setInviteFor] = useState('');
  const [assign, setAssign] = useState<Record<string, string>>({});
  const nameOf = (id: string | null) => people.find((p) => p.participantId === id)?.displayName ?? '';
  const nameOfUid = (u: string) => people.find((p) => p.claimedByUid === u)?.displayName ?? t('a member');

  async function loadRoster() {
    try { const r = await call<MemberList>('v2ListMembers', { groupId }); setRoster(r && Array.isArray(r.members) ? r : null); } catch { setRoster(null); }
  }
  useEffect(() => { void loadRoster(); }, [groupId, isOwner, people]); // eslint-disable-line react-hooks/exhaustive-deps
  const mine = roster?.members.find((m) => m.uid === uid);
  const proposedToMe = mine?.pendingProposedBy && mine.pendingParticipantId ? mine.pendingParticipantId : null;

  async function act(fn: () => Promise<unknown>, done: string) {
    if (busy) return;
    setBusy(true); setError(null); setNotice(null);
    try { await fn(); setNotice(done); onChanged(); await loadRoster(); } catch (e) { setError(serverMessage(e)); } finally { setBusy(false); }
  }
  const setApproval = (enabled: boolean) => act(() => call('v2SetClaimApproval', { groupId, enabled }), enabled ? t('Claims now need your approval.') : t('Claims no longer need approval.'));
  const resolve = (targetUid: string, approve: boolean) => act(() => call('v2ResolveClaim', { operationId: newId(), groupId, targetUid, approve }), approve ? t('Claim approved.') : t('Claim rejected.'));
  const withdraw = (targetUid: string) => act(() => call('v2ResolveClaim', { operationId: newId(), groupId, targetUid, approve: false }), t('Suggestion withdrawn.'));
  // Assigning only proposes (identity isolation item 3): nothing is linked until that member accepts.
  const setLinkFor = (targetUid: string, participantId: string | null) => act(() => call('v2SetLink', { operationId: newId(), groupId, targetUid, participantId }), participantId ? t('Sent. They need to accept it.') : t('Unlinked.'));
  // Accepting is "this is me" for the proposed person; declining re-sends the current link (or none).
  const answerProposal = (accept: boolean) => act(() => call('v2LinkSelf', { operationId: newId(), groupId, participantId: accept ? proposedToMe : people.find((p) => p.claimedByUid === uid)?.participantId ?? null }), accept ? t('Linked.') : t('Declined.'));

  async function loadInvites() {
    try { const r = await call<InviteInfo[]>('v2ListInvites', { groupId }); setInvites(Array.isArray(r) ? r : null); } catch { setInvites(null); }
  }
  useEffect(() => { onInvites?.(!!invites?.some((i) => !i.revokedAt && i.expiresAt > Date.now() && i.uses < i.maxUses)); }, [invites]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (canWrite) void loadInvites(); }, [groupId, canWrite]); // eslint-disable-line react-hooks/exhaustive-deps

  async function turnOffOld(inviteId: string) {
    if (busy) return;
    setBusy(true); setError(null); setNotice(null);
    try { await call('v2RevokeInvite', { groupId, inviteId }); setNotice(t('The link no longer works.')); await loadInvites(); } catch (e) { setError(serverMessage(e)); } finally { setBusy(false); }
  }

  async function rename(ev: FormEvent) {
    ev.preventDefault();
    const r = renaming; const p = rawPeople.find((x) => x.participantId === r?.id);
    const clean = r?.name.trim();
    if (!r || !p || !clean || busy) return;
    if (clean === p.displayName) { setRenaming(null); return; }
    setBusy(true); setError(null); setNotice(null);
    try {
      await call('v2UpdateParticipant', { operationId: r.operationId, groupId, participantId: p.participantId, expectedRevision: p.revision, displayName: clean });
      setRenaming(null); setNotice(t('Name changed.')); onChanged();
    } catch (e) { setError(serverMessage(e)); } finally { setBusy(false); }
  }

  async function add(ev: FormEvent) {
    ev.preventDefault();
    const clean = name.trim();
    if (!clean || busy) return;
    const draftKey = JSON.stringify([clean, shareEarlier, shareEarlier ? startDate : joiningDay]);
    if (addOp.current?.name !== draftKey) addOp.current = { name: draftKey, operationId: newId(), participantId: newId() };
    const op = addOp.current;
    setBusy(true); setError(null); setNotice(null);
    const participant = { participantId: op.participantId, displayName: clean,
      joiningPolicy: shareEarlier ? 'RETROACTIVE' : 'PROSPECTIVE', effectiveFromDate: shareEarlier ? startDate : joiningDay };
    try {
      await call('v2AddParticipant', { operationId: op.operationId, groupId, ...participant });
      addOp.current = null; setName(''); setNotice(t('{0} was added.', [clean])); onChanged();
    } catch (e) {
      const err = e as { code?: string; requestId?: string };
      if (err?.code !== 'APPROVAL_REQUIRED') { setError(serverMessage(e)); return; }
      // Sharing earlier expenses needs everyone affected to agree: send the same addition as a request (same operation and person ids on retry).
      try {
        if (!err.requestId) await call('v2RequestParticipantChange', { operationId: op.operationId, groupId, kind: 'add', participant });
        addOp.current = null; setName(''); setNotice(t('Sent for approval. Everyone affected will be asked.')); setReqKey((k) => k + 1); onChanged();
      } catch (e2) { setError(serverMessage(e2)); }
    } finally { setBusy(false); }
  }

  async function invite() {
    if (busy) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const r = await call<{ token: string; inviteId: string }>('v2CreateInvite', { groupId, role, ...(inviteFor && { participantId: inviteFor }) });
      setLink({ url: `${location.origin}/join/${r.token}`, inviteId: r.inviteId }); void loadInvites();
    } catch (e) { setError(serverMessage(e)); } finally { setBusy(false); }
  }

  async function copy() {
    try { await navigator.clipboard.writeText(link!.url); setNotice(t('Link copied.')); } catch { setNotice(t('Select the link and copy it.')); }
  }

  async function turnOff() {
    if (busy || !link) return;
    setBusy(true); setError(null); setNotice(null);
    try { await call('v2RevokeInvite', { groupId, inviteId: link.inviteId }); setLink(null); setNotice(t('The link no longer works.')); void loadInvites(); } catch (e) { setError(serverMessage(e)); } finally { setBusy(false); }
  }

  const resolved = (msg: string) => { setLeaving(null); setNotice(msg); setReqKey((k) => k + 1); onChanged(); };
  const makeOwnerNow = (successor: string) => act(async () => { await transferOwnership(groupId, successor); setMakeOwner(null); setReqKey((k) => k + 1); }, t('Sent to {0}. They become owner once they accept under Requests.', [nameOfUid(successor)]));
  const toggleApproval = async (enabled: boolean) => {
    if (busy) return;
    const previous = approvalRequired;
    approvalChanging.current = true; setApprovalOn(enabled);
    setBusy(true); setError(null); setNotice(null);
    try {
      await setApprovalRequired(groupId, enabled);
      setNotice(enabled ? t('Expense changes now need everyone affected to agree.') : t('Expense changes no longer need approval.'));
      setReqKey(k => k + 1); onChanged();
    } catch (e) { setApprovalOn(previous); setError(serverMessage(e)); }
    finally { approvalChanging.current = false; setBusy(false); }
  };

  async function me(participantId: string) {
    if (busy) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const r = await linkSelf(groupId, participantId);
      if (r?.doc?.pendingParticipantId) setNotice(t('Waiting for the owner to approve.'));
      onChanged();
    } catch (e) { setError(serverMessage(e)); } finally { setBusy(false); }
  }

  const ownerNames = people.filter((p) => roster?.ownerParticipantIds?.includes(p.participantId)).map((p) => p.displayName);
  return (
    <div className="stack full members">
      {ownerNames.length > 0 && <p>{t('Owner: {0}', [ownerNames.join(', ')])}</p>}
      {proposedToMe && (
        <div className="stack">
          <p>{t('The owner says you are {0}. Is that right?', [nameOf(proposedToMe)])}</p>
          <p>{t('Only say yes if it’s you. Your account will be {0} in this group.', [nameOf(proposedToMe)])}</p>
          <p>
            <button type="button" className="btn" disabled={busy} onClick={() => void answerProposal(true)}>{t('Yes, that’s me')}</button>{' '}
            <button type="button" className="btn secondary" disabled={busy} onClick={() => void answerProposal(false)}>{t('Not me')}</button>
          </p>
        </div>
      )}
      {!linked && !proposedToMe && people.some((p) => !p.claimedByUid && !isLeft(p)) && (
        <div className="stack" id="choose-who" tabIndex={-1}>
          <h3>{t('Which person are you?')}</h3>
          <ul className="list">{people.filter((p) => !p.claimedByUid && !isLeft(p)).map((p) => (
            <li key={p.participantId}>{p.displayName} <button type="button" className="btn secondary" disabled={busy} aria-label={t('I am {0}', [p.displayName])} onClick={() => void me(p.participantId)}>{t('This is me')}</button></li>
          ))}</ul>
        </div>
      )}
      <div className="stack full">
        <h2 className="section">{t('People')}</h2>
        <p className="hint">{t('Linked people are matched to a signed-in account. Not linked people were added by name only.')}</p>
        <ul className="people-list full">{people.map((p) => {
          const mineRow = p.claimedByUid === uid;
          const theirs = !!p.claimedByUid && !mineRow && !isLeft(p);
          const personRole = !p.claimedByUid ? null : roster?.ownerParticipantIds?.includes(p.participantId) ? 'owner' : mineRow ? (isOwner ? 'owner' : canWrite ? 'editor' : 'viewer') : roster?.members.find((m) => m.uid === p.claimedByUid)?.role ?? null;
          const b = balances.get(p.participantId);
          const tone = b === undefined ? '' : b > 0 ? 'owed' : b < 0 ? 'owes' : 'even';
          const tot = totals.get(p.participantId);
          const canMakeOwner = isOwner && theirs;
          return (
            <li key={p.participantId} className="person">
              {renaming?.id === p.participantId ? (
                <form className="stack full" onSubmit={(e) => void rename(e)}>
                  <label className="field">{t('Name')}
                    <input value={renaming.name} maxLength={60} onChange={(e) => setRenaming({ ...renaming, name: e.target.value })} />
                  </label>
                  <div className="account-actions">
                    <button type="submit" className="btn" disabled={busy || !renaming.name.trim()}>{t('Save')}</button>
                    <button type="button" className="btn secondary" onClick={() => setRenaming(null)}>{t('Cancel')}</button>
                  </div>
                </form>
              ) : (
                <>
                  <div className="person-main">
                    <strong>{p.displayName}</strong>
                    <span className="person-tags">
                      {mineRow && <span className="chip">{t('You')}</span>}
                      {personRole && <span className="chip">{roleLabel(personRole)}</span>}
                      {isLeft(p) && <span className="chip">{t('Former member')}</span>}
                      {p.claimedByUid
                        ? <span className="chip good"><Icon name="check" size={16} /> {t('Linked')}</span>
                        : <span className="chip"><span aria-hidden="true">○</span> {t('Not linked')}</span>}
                    </span>
                  </div>
                  <div className="person-money">
                    {b !== undefined && <span className={`person-bal ${tone}`}><Icon name={b > 0 ? 'arrow-up' : b < 0 ? 'arrow-down' : 'check'} size={14} /> {balanceCue(p.participantId)}</span>}
                    {tot && <small>{t('Paid')} {formatMoney(tot.paid, currency)} · {t('Share')} {formatMoney(tot.share, currency)}</small>}
                  </div>
                  {(canWrite || canMakeOwner) && (
                    <details className="more person-menu">
                      <summary aria-label={t('Actions for {0}', [p.displayName])}>{t('Actions')}</summary>
                      <div className="settle-more">
                        {canWrite && <button type="button" className="btn secondary" aria-label={t('Rename {0}', [p.displayName])} onClick={() => setRenaming({ id: p.participantId, name: rawPeople.find((x) => x.participantId === p.participantId)?.displayName ?? p.displayName, operationId: newId() })}>{t('Rename')}</button>}
                        {canMakeOwner && <button type="button" className="btn secondary" disabled={busy} aria-label={t('Make {0} the owner', [p.displayName])} onClick={() => setMakeOwner(p.claimedByUid!)}>{t('Make owner')}</button>}
                        {canMakeOwner && <button type="button" className="btn secondary" disabled={busy} aria-label={t('Disconnect account from {0}', [p.displayName])} onClick={() => void setLinkFor(p.claimedByUid!, null)}>{t('Disconnect account from person')}</button>}
                        {canMakeOwner && <button type="button" className="btn secondary danger" disabled={busy} aria-label={t('Remove access for {0}', [p.displayName])} onClick={() => { setNotice(null); setLeaving(p.claimedByUid!); }}>{t('Remove access')}</button>}
                      </div>
                    </details>
                  )}
                  {canMakeOwner && makeOwner === p.claimedByUid && (
                    <div className="person-confirm">
                      <span>{t('Make {0} the owner? They have to accept under Requests. You become an editor once they accept.', [p.displayName])}</span>
                      <div className="account-actions">
                        <button type="button" className="btn" disabled={busy} aria-label={t('Confirm making {0} the owner', [p.displayName])} onClick={() => void makeOwnerNow(p.claimedByUid!)}>{t('Make owner')}</button>
                        <button type="button" className="btn secondary" onClick={() => setMakeOwner(null)}>{t('Cancel')}</button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </li>
          );
        })}</ul>
      </div>
      {canWrite && (
        <>
          <form id="add-person" className="stack" onSubmit={(e) => void add(e)}>
            <h3>{t('Add a person')}</h3>
            <label className="field">{t('Name')}
              <input value={name} disabled={busy} maxLength={60} onChange={(e) => { setName(e.target.value); setNotice(null); }} />
            </label>
            <label><input type="checkbox" disabled={busy} checked={shareEarlier} onChange={(e) => setShareEarlier(e.target.checked)} /> {t('Share earlier costs too')}</label>
            {!shareEarlier && <label className="field">{t('Joining day')}
              <input type="date" required min={startDate} value={joiningDay} disabled={busy} onChange={(e) => setJoiningDay(e.target.value)} />
            </label>}
            <button type="submit" className="btn secondary" disabled={busy || !name.trim()}>{t('Add person')}</button>
          </form>
          <div id="invite-someone" className="stack">
            <h3>{t('Invite someone')}</h3>
            <label className="field">{t('They can')}
              <select value={role} onChange={(e) => { setRole(e.target.value as 'editor' | 'viewer'); setLink(null); }}>
                <option value="editor">{t('Add and edit expenses')}</option>
                <option value="viewer">{t('Only view')}</option>
              </select>
            </label>
            {isOwner && people.some((p) => p.isActive && !isLeft(p) && !p.claimedByUid) && (
              <label className="field">{t('Invite for')}
                <select value={inviteFor} onChange={(e) => { setInviteFor(e.target.value); setLink(null); }}>
                  <option value="">{t('Anyone (they choose who they are)')}</option>
                  {people.filter((p) => p.isActive && !isLeft(p) && !p.claimedByUid).map((p) => <option key={p.participantId} value={p.participantId}>{p.displayName}</option>)}
                </select>
              </label>
            )}
            <button type="button" className="btn secondary" disabled={busy} {...offlineProps(online, 'invite-offline')} onClick={() => { if (online) void invite(); }}>{t('Create invite link')}</button>
            <OfflineReason id="invite-offline" />
            {link && (
              <div className="stack">
                <p>{inviteFor ? t('Share this link. It works once, for {0}, and expires in 7 days.', [nameOf(inviteFor)]) : t('Share this link. It works for 10 people and expires in 7 days.')}</p>
                <input readOnly value={link.url} aria-label={t('Invite link')} onFocus={(e) => e.currentTarget.select()} />
                <button type="button" className="btn secondary" onClick={() => void copy()}>{t('Copy link')}</button>
                <button type="button" className="btn secondary danger" disabled={busy} onClick={() => void turnOff()}>{t('Turn off this link')}</button>
              </div>
            )}
          </div>
          {invites && invites.some((i) => !i.revokedAt && i.expiresAt > Date.now() && i.uses < i.maxUses) && (
            <div className="stack">
              <h3>{t('Active invite links')}</h3>
              <ul className="list">{invites.filter((i) => !i.revokedAt && i.expiresAt > Date.now() && i.uses < i.maxUses).map((i) => (
                <li key={i.inviteId}>
                  {i.role === 'editor' ? t('Add and edit expenses') : t('Only view')} · {i.participantName ? `${t('for {0}', [i.participantName])} · ` : ''}{t('{0} of {1} used', [String(i.uses), String(i.maxUses)])} · {t('expires {0}', [new Date(i.expiresAt).toISOString().slice(0, 10)])}{' '}
                  <button type="button" className="btn secondary danger" disabled={busy} aria-label={t('Turn off link created {0}', [new Date(i.createdAt).toISOString().slice(0, 10)])} onClick={() => void turnOffOld(i.inviteId)}>{t('Turn off this link')}</button>
                </li>
              ))}</ul>
            </div>
          )}
        </>
      )}
      {isOwner && roster && (
        <div className="stack">
          <h3>{t('Matching people to accounts')}</h3>
          <p>{t('A person is a name you split costs with. An account is someone who signed in. Match them so each account sees its own balance.')}</p>
          <label>
            <input type="checkbox" checked={roster.claimApproval} disabled={busy} onChange={(e) => void setApproval(e.target.checked)} /> {t('Owner approves account matches')}
          </label>
          <p>{t('When on, someone who picks a person waits for an owner to approve it. Links made for one person are trusted.')}</p>
          {roster.members.filter((m) => m.pendingParticipantId && m.pendingProposedBy).map((m) => (
            <p key={m.uid}>{t('Waiting for a member to accept being {0}.', [nameOf(m.pendingParticipantId)])}{' '}
              <button type="button" className="btn secondary" disabled={busy} aria-label={t('Withdraw suggestion for {0}', [nameOf(m.pendingParticipantId)])} onClick={() => void withdraw(m.uid)}>{t('Withdraw')}</button>
            </p>
          ))}
          {roster.members.filter((m) => m.pendingParticipantId && !m.pendingProposedBy).map((m) => (
            <p key={m.uid}>{t('A member asks to be {0}.', [nameOf(m.pendingParticipantId)])}{' '}
              <button type="button" className="btn" disabled={busy} aria-label={t('Approve request for {0}', [nameOf(m.pendingParticipantId)])} onClick={() => void resolve(m.uid, true)}>{t('Approve')}</button>{' '}
              <button type="button" className="btn secondary" disabled={busy} aria-label={t('Reject request for {0}', [nameOf(m.pendingParticipantId)])} onClick={() => void resolve(m.uid, false)}>{t('Reject')}</button>
            </p>
          ))}
          {roster.members.filter((m) => m.uid !== uid && !m.linkedParticipantId && !m.pendingParticipantId).map((m) => {
            const joined = new Date(m.joinedAt).toISOString().slice(0, 10);
            const options = people.filter((p) => p.isActive && !isLeft(p) && !p.claimedByUid);
            return (
              <div key={m.uid} className="stack">
                <label className="field">{t('Member who joined {0} ({1})', [joined, roleLabel(m.role)])}
                  <select value={assign[m.uid] ?? ''} onChange={(e) => setAssign({ ...assign, [m.uid]: e.target.value })}>
                    <option value="">{t('Choose a person')}</option>
                    {options.map((p) => <option key={p.participantId} value={p.participantId}>{p.displayName}</option>)}
                  </select>
                </label>
                <button type="button" className="btn secondary" disabled={busy || !assign[m.uid]} aria-label={t('Assign member who joined {0}', [joined])} onClick={() => void setLinkFor(m.uid, assign[m.uid])}>{t('Assign')}</button>
              </div>
            );
          })}
        </div>
      )}
      {isOwner && (
        <label>
          <input type="checkbox" checked={approvalRequired} disabled={busy} onChange={(e) => void toggleApproval(e.target.checked)} /> {t('Ask everyone affected before expenses are changed or deleted')}
        </label>
      )}
      {leaving && <Resolution key={leaving} groupId={groupId} targetUid={leaving} self={leaving === uid}
        successors={people.filter((p) => !!p.claimedByUid && p.claimedByUid !== uid && !isLeft(p)).map((p) => ({ uid: p.claimedByUid!, name: p.displayName }))} onClose={() => setLeaving(null)} onDone={resolved} />}
      <Requests groupId={groupId} uid={uid} myParticipantId={people.find((p) => p.claimedByUid === uid)?.participantId ?? null} currency={currency} nameOf={nameOfUid} isOwner={isOwner} refreshKey={reqKey} onChanged={onChanged} onVotes={onVotes}
        onLoaded={(l: RequestList) => { if (!approvalChanging.current) setApprovalOn(l.approvalRequired); }} />
      {linked && !leaving && <button type="button" className="btn secondary danger" disabled={busy} onClick={() => { setNotice(null); setLeaving(uid); }}>{t('Leave this group')}</button>}
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
