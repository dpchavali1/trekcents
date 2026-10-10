import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ParticipantDoc } from '../../../src/domain/schema';
import { call } from '../auth/api';
import { linkSelf, newId } from '../groups/api';
import { t } from '../i18n';
import { serverMessage } from './ExpenseDialog';

interface InviteInfo { inviteId: string; role: 'editor' | 'viewer'; mine: boolean; createdAt: number; expiresAt: number; maxUses: number; uses: number; revokedAt: number | null }

/**
 * Guided "add people, then invite" controls. Adding a person here only names them for splitting; an invite is what
 * lets a real account see and edit the group. Tokens are shown once and never stored.
 */
export function Members({ groupId, startDate, people, uid, canWrite, isOwner, onChanged }: {
  groupId: string; startDate: string; people: readonly ParticipantDoc[]; uid: string; canWrite: boolean; isOwner: boolean; onChanged: () => void;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [role, setRole] = useState<'editor' | 'viewer'>('editor');
  const [link, setLink] = useState<{ url: string; inviteId: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  // One operationId per distinct name, reused on retry so a lost reply cannot add the person twice.
  const addOp = useRef<{ name: string; operationId: string; participantId: string } | null>(null);
  const [invites, setInvites] = useState<InviteInfo[] | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string; operationId: string } | null>(null);
  const linked = people.some((p) => p.claimedByUid === uid);

  async function loadInvites() {
    try { const r = await call<InviteInfo[]>('v2ListInvites', { groupId }); setInvites(Array.isArray(r) ? r : null); } catch { setInvites(null); }
  }
  useEffect(() => { if (canWrite) void loadInvites(); }, [groupId, canWrite]); // eslint-disable-line react-hooks/exhaustive-deps

  async function turnOffOld(inviteId: string) {
    if (busy) return;
    setBusy(true); setError(null); setNotice(null);
    try { await call('v2RevokeInvite', { groupId, inviteId }); setNotice(t('The link no longer works.')); await loadInvites(); } catch (e) { setError(serverMessage(e)); } finally { setBusy(false); }
  }

  async function rename(ev: FormEvent) {
    ev.preventDefault();
    const r = renaming; const p = people.find((x) => x.participantId === r?.id);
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
    if (addOp.current?.name !== clean) addOp.current = { name: clean, operationId: newId(), participantId: newId() };
    const op = addOp.current;
    setBusy(true); setError(null); setNotice(null);
    try {
      await call('v2AddParticipant', { operationId: op.operationId, groupId, participantId: op.participantId, displayName: clean, joiningPolicy: 'RETROACTIVE', effectiveFromDate: startDate });
      addOp.current = null; setName(''); setNotice(t('{0} was added.', [clean])); onChanged();
    } catch (e) { setError(serverMessage(e)); } finally { setBusy(false); }
  }

  async function invite() {
    if (busy) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const r = await call<{ token: string; inviteId: string }>('v2CreateInvite', { groupId, role });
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

  async function remove(targetUid: string) {
    if (busy) return;
    setBusy(true); setError(null); setNotice(null);
    try { await call('v2RevokeAccess', { operationId: newId(), groupId, targetUid }); setRemoving(null); setNotice(t('Access removed.')); onChanged(); } catch (e) { setError(serverMessage(e)); } finally { setBusy(false); }
  }

  async function me(participantId: string) {
    if (busy) return;
    setBusy(true); setError(null); setNotice(null);
    try { await linkSelf(groupId, participantId); onChanged(); } catch (e) { setError(serverMessage(e)); } finally { setBusy(false); }
  }

  return (
    <div className="stack full members">
      {!linked && people.some((p) => !p.claimedByUid) && (
        <div className="stack">
          <h3>{t('Which person are you?')}</h3>
          <ul className="list">{people.filter((p) => !p.claimedByUid).map((p) => (
            <li key={p.participantId}>{p.displayName} <button type="button" className="btn secondary" disabled={busy} aria-label={t('I am {0}', [p.displayName])} onClick={() => void me(p.participantId)}>{t('This is me')}</button></li>
          ))}</ul>
        </div>
      )}
      {canWrite && (
        <>
          <form className="stack" onSubmit={(e) => void add(e)}>
            <h3>{t('Add a person')}</h3>
            <label className="field">{t('Name')}
              <input value={name} maxLength={60} onChange={(e) => { setName(e.target.value); setNotice(null); }} />
            </label>
            <button type="submit" className="btn secondary" disabled={busy || !name.trim()}>{t('Add person')}</button>
          </form>
          <div className="stack">
            <h3>{t('Invite someone')}</h3>
            <label className="field">{t('They can')}
              <select value={role} onChange={(e) => { setRole(e.target.value as 'editor' | 'viewer'); setLink(null); }}>
                <option value="editor">{t('Add and edit expenses')}</option>
                <option value="viewer">{t('Only view')}</option>
              </select>
            </label>
            <button type="button" className="btn secondary" disabled={busy} onClick={() => void invite()}>{t('Create invite link')}</button>
            {link && (
              <div className="stack">
                <p>{t('Share this link. It works for 10 people and expires in 7 days.')}</p>
                <input readOnly value={link.url} aria-label={t('Invite link')} onFocus={(e) => e.currentTarget.select()} />
                <button type="button" className="btn secondary" onClick={() => void copy()}>{t('Copy link')}</button>
                <button type="button" className="btn secondary" disabled={busy} onClick={() => void turnOff()}>{t('Turn off this link')}</button>
              </div>
            )}
          </div>
          <div className="stack">
            <h3>{t('People')}</h3>
            <ul className="list">{people.map((p) => (
              <li key={p.participantId}>
                {renaming?.id === p.participantId ? (
                  <form className="stack" onSubmit={(e) => void rename(e)}>
                    <label className="field">{t('Name')}
                      <input value={renaming.name} maxLength={60} onChange={(e) => setRenaming({ ...renaming, name: e.target.value })} />
                    </label>
                    <button type="submit" className="btn" disabled={busy || !renaming.name.trim()}>{t('Save')}</button>{' '}
                    <button type="button" className="btn secondary" onClick={() => setRenaming(null)}>{t('Cancel')}</button>
                  </form>
                ) : (
                  <>{p.displayName}{' '}
                    <button type="button" className="btn secondary" aria-label={t('Rename {0}', [p.displayName])} onClick={() => setRenaming({ id: p.participantId, name: p.displayName, operationId: newId() })}>{t('Rename')}</button>
                  </>
                )}
              </li>
            ))}</ul>
          </div>
          {invites && invites.some((i) => !i.revokedAt && i.expiresAt > Date.now() && i.uses < i.maxUses) && (
            <div className="stack">
              <h3>{t('Active invite links')}</h3>
              <ul className="list">{invites.filter((i) => !i.revokedAt && i.expiresAt > Date.now() && i.uses < i.maxUses).map((i) => (
                <li key={i.inviteId}>
                  {i.role === 'editor' ? t('Add and edit expenses') : t('Only view')} · {t('{0} of {1} used', [String(i.uses), String(i.maxUses)])} · {t('expires {0}', [new Date(i.expiresAt).toISOString().slice(0, 10)])}{' '}
                  <button type="button" className="btn secondary" disabled={busy} aria-label={t('Turn off link created {0}', [new Date(i.createdAt).toISOString().slice(0, 10)])} onClick={() => void turnOffOld(i.inviteId)}>{t('Turn off this link')}</button>
                </li>
              ))}</ul>
            </div>
          )}
        </>
      )}
      {isOwner && people.some((p) => p.claimedByUid && p.claimedByUid !== uid) && (
        <div className="stack">
          <h3>{t('Remove access')}</h3>
          <ul className="list">{people.filter((p) => p.claimedByUid && p.claimedByUid !== uid).map((p) => (
            <li key={p.participantId}>{p.displayName}{' '}
              {removing === p.participantId ? (
                <>
                  <span>{t('They will no longer see this group. Their past expenses stay.')}</span>{' '}
                  <button type="button" className="btn" disabled={busy} aria-label={t('Confirm removing {0}', [p.displayName])} onClick={() => void remove(p.claimedByUid!)}>{t('Remove')}</button>{' '}
                  <button type="button" className="btn secondary" onClick={() => setRemoving(null)}>{t('Cancel')}</button>
                </>
              ) : <button type="button" className="btn secondary" aria-label={t('Remove access for {0}', [p.displayName])} onClick={() => setRemoving(p.participantId)}>{t('Remove access')}</button>}
            </li>
          ))}</ul>
        </div>
      )}
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
