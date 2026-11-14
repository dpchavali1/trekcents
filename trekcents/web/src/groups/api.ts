import type { GroupDoc, ParticipantDoc, Role } from '../../../src/domain/schema';
import { todayIn } from '../../../src/domain/dates';
import { normalizeDescription } from '../../../src/domain/groupCommands';
import { call, request } from '../auth/api';
import { GROUP_LOAD_CONCURRENCY, mapLimit } from './pool';

export interface MyGroup { groupId: string; role: Role; revoked: boolean; members: number }
export interface GroupSummary extends MyGroup { group: GroupDoc }
export interface InvitePreview { groupName: string; peopleCount: number; invitedBy: string | null; role: Role; expiresAt: number; alreadyMember: boolean; participantName?: string;
  /** What the group is for, when the owner wrote one (workers before group descriptions never send it). */
  description?: string }
interface Feed { items: { entityType: string; doc?: unknown }[]; hasMore?: boolean; nextSeq?: number }

export const INVITE_TOKEN = /^[A-Za-z0-9_-]{22}$/;
export const newId = () => crypto.randomUUID();

const feed = (groupId: string, limit: number, since = 0, signal?: AbortSignal) => request<Feed>('GET', `/v1/groups/${encodeURIComponent(groupId)}/changes?since=${since}&limit=${limit}`, undefined, signal);

/** A transient read failure must not turn a known group into a missing group. */
export async function loadGroups(signal?: AbortSignal): Promise<GroupSummary[]> {
  const mine = (await request<MyGroup[]>('GET', '/v1/me/groups', undefined, signal)).filter((g) => !g.revoked);
  // The feed always opens with the group doc, so one change row is enough. A few at a time, so a large account does
  // not send every request at once.
  const docs = await mapLimit(mine, GROUP_LOAD_CONCURRENCY, (g) => feed(g.groupId, 1, 0, signal).then((f) => f.items.find((i) => i.entityType === 'group')?.doc as GroupDoc | undefined).catch((e) => { if (e?.status === 403 || e?.status === 404) return undefined; throw e; }), signal);
  return mine.flatMap((g, i) => (docs[i] ? [{ ...g, group: docs[i]! }] : []));
}

export async function loadParticipants(groupId: string): Promise<ParticipantDoc[]> {
  const people = new Map<string, ParticipantDoc>();
  let since = 0;
  for (;;) {
    const f = await feed(groupId, 200, since);
    for (const item of f.items) {
      if (item.entityType === 'participant') {
        const person = item.doc as ParticipantDoc;
        const previous = people.get(person.participantId);
        if (!previous || person.revision >= previous.revision) people.set(person.participantId, person);
      }
    }
    if (!f.hasMore) return [...people.values()];
    if (f.nextSeq === undefined || f.nextSeq <= since) throw { status: 0, code: 'BAD_CURSOR' };
    since = f.nextSeq;
  }
}

/** `description` is optional; blank means none. */
export interface NewGroup { name: string; currency: string; yourName: string; description?: string }
export function prepareCreateGroup({ name, currency, yourName, description = '' }: NewGroup) {
  const about = normalizeDescription(description);
  const me = newId();
  let tz = 'UTC';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { /* keep UTC */ }
  const body = {
    operationId: newId(), groupId: newId(), name, ...(about !== null && { description: about }), groupCurrencyCode: currency, accountingTimeZone: tz, accountingStartDate: todayIn(tz),
    participants: [{ participantId: me, displayName: yourName }], creatorParticipantId: me,
  };
  return Object.assign(() => call('v2CreateGroup', body), { groupId: body.groupId });
}
export const createGroup = (input: NewGroup) => prepareCreateGroup(input)();

export const previewInvite = (token: string) => call<InvitePreview>('v2PreviewInvite', { token });
/** Signed out: only the group's name, so the invite says which group it is before asking for an email. Token in the body, never the URL. */
export const inviteGroupName = (token: string) => request<{ groupName: string }>('POST', '/v1/invites/name', { token }).then((r) => r.groupName);
export const redeemInvite = (token: string) => call<{ groupId: string; role: Role; alreadyMember: boolean; linkedParticipantId?: string }>('v2RedeemInvite', { token });
/** `pendingParticipantId` comes back instead of a link when the group's owner must approve claims (picking a person, not a bound invite). */
export const linkSelf = (groupId: string, participantId: string) => call<{ revision: number; doc: { linkedParticipantId?: string; pendingParticipantId?: string } }>('v2LinkSelf', { operationId: newId(), groupId, participantId });

// The invite token survives a sign-in redirect in this tab's sessionStorage only: never in a URL, a log or Google's redirect.
const PENDING = 'trekcents.pendingInvite';
export const stashInvite = (token: string) => { try { sessionStorage.setItem(PENDING, token); } catch { /* storage unavailable */ } };
export const clearInvite = () => { try { sessionStorage.removeItem(PENDING); } catch { /* storage unavailable */ } };
export function pendingInvite(): string | null {
  try { const v = sessionStorage.getItem(PENDING); return v && INVITE_TOKEN.test(v) ? v : null; } catch { return null; }
}

export const myRole = async (groupId: string): Promise<Role | null> =>
  (await request<MyGroup[]>('GET', '/v1/me/groups')).find((g) => g.groupId === groupId && !g.revoked)?.role ?? null;
