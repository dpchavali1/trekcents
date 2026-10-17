// Pending "this is me" claims (identity isolation item 2) and owner proposals (item 3). Not in the change feed, so read
// live and polled like requests: an owner sees every member, anyone else only their own row.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MemberLink, MemberList } from '../../data/groupActions';
import type { AccessDoc, ParticipantDoc } from '../../domain/schema';
import { useAppData } from '../app/AppData';

const POLL_MS = 60_000;

export interface Claims {
  members: MemberLink[];
  // The people the group's owners are linked to, visible to every member.
  ownerIds: string[];
  // This account's own claim waiting for the owner, if any.
  myPending: string | null;
  // The person an owner proposed this account is; nothing is linked until it accepts.
  myProposal: string | null;
  // Other members waiting for this owner to answer (not the owner's own proposals, which wait on the member).
  waiting: MemberLink[];
  reload: () => Promise<void>;
  // Apply a "this is me" result at once rather than waiting for the next poll.
  adopt: (doc: AccessDoc) => void;
}

export function useClaims(groupId: string, enabled: boolean): Claims {
  const app = useAppData();
  const { actions, uid, changed } = app;
  const [members, setMembers] = useState<MemberLink[]>([]);
  const [ownerIds, setOwnerIds] = useState<string[]>([]);
  const apply = useCallback((l: MemberList) => { setMembers(l.members); setOwnerIds(l.ownerParticipantIds); }, []);
  const reload = useCallback(async () => {
    if (!enabled || !uid) return;
    const r = await actions.listMembers(groupId);
    if (r.ok) apply(r.value);
  }, [actions, uid, groupId, enabled, apply]);
  useEffect(() => {
    if (!enabled || !uid) return;
    let live = true;
    const pull = () => actions.listMembers(groupId).then((r) => { if (live && r.ok) apply(r.value); });
    void pull();
    const timer = setInterval(() => void pull(), POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, [actions, uid, groupId, enabled, apply]);

  const adopt = useCallback((doc: AccessDoc) => {
    const next = { linkedParticipantId: doc.linkedParticipantId ?? null, pendingParticipantId: doc.pendingParticipantId ?? null, pendingProposedBy: doc.pendingProposedBy ?? null };
    setMembers((ms) => ms.some((m) => m.uid === doc.uid)
      ? ms.map((m) => (m.uid === doc.uid ? { ...m, ...next } : m))
      : [...ms, { uid: doc.uid, role: doc.role, joinedAt: doc.joinedAt as number, ...next }]);
  }, []);

  // A claim that was waiting and no longer is (approved or rejected) may have changed who is who: refresh.
  const before = useRef<Set<string>>(new Set());
  useEffect(() => {
    const now = new Set(members.filter((m) => m.pendingParticipantId).map((m) => m.uid));
    const resolved = [...before.current].some((u) => !now.has(u));
    before.current = now;
    if (resolved) changed();
  }, [members, changed]);

  const mine = members.find((m) => m.uid === uid);
  const myPending = (!mine?.pendingProposedBy && mine?.pendingParticipantId) || null;
  const myProposal = (mine?.pendingProposedBy && mine.pendingParticipantId) || null;
  const waiting = members.filter((m) => m.uid !== uid && m.pendingParticipantId && !m.pendingProposedBy);
  return { members, ownerIds, myPending, myProposal, waiting, reload, adopt };
}

// How the owner sees a claimant: by the person they are already linked to, never by login details.
export function claimantName(member: MemberLink, people: readonly ParticipantDoc[]): string | null {
  const id = member.linkedParticipantId;
  return (id && people.find((p) => p.participantId === id)?.displayName) || null;
}
