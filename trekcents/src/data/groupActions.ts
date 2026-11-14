import { LOCAL_UID, isSample } from './sample';
import { currencyExponent } from '../domain/currencies';
// Online-only group actions (spec 3.1, 3.4): create, join, invite. Each one
// reports success only when the server answered (AT-037). Ids come from a
// draft minted when the sheet opens, so a retry after a lost response
// replays the same operation instead of creating a second group.
import { normalizeDescription, type CreateGroupRequest } from '../domain/groupCommands';
import { todayIn } from '../domain/dates';
import { GROUP_EVENTS_VERSION, type HistoryPage } from '../domain/history';
import type { NotificationPrefs } from '../domain/notificationPrefs';
import type { AccessDoc, ExpenseDoc, GroupDoc, ParticipantDoc, Role } from '../domain/schema';
import type { Call } from './expenseTransport';
import type { GroupStore } from './groups';
import { createMembershipActions } from './membershipActions';
import type { SampleItems } from '../domain/seedScenarios';
import { createSampleGroupActions } from './sampleGroup';
import { createSettlementActions } from './settlementActions';
import { RECEIPT_CALLABLES } from './receipts';
import type { Repo } from './repo';
import { runCloudCommand, type CloudResult, type SessionDeps } from './session';
import type { DataDeps } from './sql';

export const GROUP_CALLABLES = {
  create: 'v2CreateGroup',
  setDescription: 'v2SetGroupDescription',
  invite: 'v2CreateInvite',
  revokeInvite: 'v2RevokeInvite',
  listInvites: 'v2ListInvites',
  createGuestLink: 'v2CreateGuestLink',
  listGuestLinks: 'v2ListGuestLinks',
  revokeGuestLink: 'v2RevokeGuestLink',
  preview: 'v2PreviewInvite',
  redeem: 'v2RedeemInvite',
  redeemLegacy: 'v2RedeemLegacyCode',
  history: 'v2GetHistory',
  linkSelf: 'v2LinkSelf',
  listMembers: 'v2ListMembers',
  resolveClaim: 'v2ResolveClaim',
  getProfile: 'v2GetProfile',
  setProfile: 'v2SetProfile',
  getNotificationPrefs: 'v2GetNotificationPrefs',
  setNotificationPrefs: 'v2SetNotificationPrefs',
  restore: 'v2RestoreExpense',
} as const;

export interface GuestLinkInfo { linkId: string; mine: boolean; createdAt: number; expiresAt: number; revokedAt: number | null }
// Owners get every invite of the group, editors only their own; never a token. `participantId` is set on a one-person link.
export interface InviteInfo { inviteId: string; mine: boolean; createdAt: number; expiresAt: number; maxUses: number; uses: number; revokedAt: number | null; participantId: string | null }

// What an invite link is for, shown before joining.
export interface InvitePreview {
  groupName: string;
  peopleCount: number;
  invitedBy: string | null;
  role: Role;
  expiresAt: number;
  alreadyMember: boolean;
  /** Set when the link is for one person: joining links you to them. */
  participantName?: string;
  /** What the group is for, when the owner wrote one (servers before group descriptions never send it). */
  description?: string;
}

// A member's link and anything pending (v2ListMembers): their own claim waiting for an owner, or (pendingProposedBy set)
// an owner's proposal waiting for them. Owners get every member, others only themselves.
// Owners are named by the person they are linked to; servers before this field send none.
export interface MemberList { members: MemberLink[]; ownerParticipantIds: string[] }

export interface MemberLink {
  uid: string;
  role: Role;
  joinedAt: number;
  linkedParticipantId: string | null;
  pendingParticipantId: string | null;
  // Absent from servers before identity isolation item 3.
  pendingProposedBy?: string | null;
}

export interface CreateGroupDraft {
  operationId: string;
  groupId: string;
  // One id per name slot, reused across retries.
  participantIds: string[];
}

export function newCreateGroupDraft(deps: Pick<DataDeps, 'uuid'>, slots: number): CreateGroupDraft {
  return {
    operationId: deps.uuid(),
    groupId: deps.uuid(),
    participantIds: Array.from({ length: slots }, () => deps.uuid()),
  };
}

export interface CreateGroupInput {
  name: string;
  currencyCode: string;
  names: string[]; // non-empty, already trimmed, in slot order
  meIndex?: number; // which name is the person using this phone
  timeZone: string;
  description?: string; // what the group is for; blank means none
}

export function createGroupRequest(draft: CreateGroupDraft, input: CreateGroupInput, now: Date): CreateGroupRequest {
  const participants = input.names.map((displayName, i) => ({ participantId: draft.participantIds[i], displayName }));
  const desc = normalizeDescription(input.description ?? '');
  return {
    operationId: draft.operationId,
    groupId: draft.groupId,
    name: input.name,
    groupCurrencyCode: input.currencyCode,
    accountingTimeZone: input.timeZone,
    accountingStartDate: todayIn(input.timeZone, now),
    participants,
    ...(input.meIndex !== undefined && { creatorParticipantId: participants[input.meIndex].participantId }),
    ...(desc !== null && { description: desc }),
  };
}

export interface GroupActionDeps {
  session: SessionDeps | null;
  call: Call | null;
  // This phone's own Authorization header, for reads that aren't callables (receipt bytes).
  authHeaders?: (() => Promise<Record<string, string>>) | null;
  fetch?: typeof fetch;
  repo: Repo;
  groups: GroupStore;
  now: () => number;
  uuid: () => string;
  // Keeps an itemized sample expense's rows on this phone so it reopens "By item" (the app wires phoneItemStore).
  rememberSampleItems?: (expenseId: string, items: SampleItems, currencyCode: string) => Promise<void>;
}

const notConfigured = { ok: false, code: 'NOT_CONFIGURED' } as const;

export function createGroupActions(d: GroupActionDeps) {
  async function joined(uid: string, groupId: string, role: Role) {
    await d.groups.joinedOnThisPhone(uid, groupId, role);
  }

  // No cloud account: the group lives on this phone only, under LOCAL_UID.
  async function createLocalGroup(req: CreateGroupRequest): Promise<CloudResult<{ uid: string; groupId: string }>> {
    const now = d.now();
    const stamp = { revision: 1, updatedAt: now, updatedByUid: LOCAL_UID };
    const group: GroupDoc = { ...stamp, schemaVersion: 2, name: req.name, groupCurrencyCode: req.groupCurrencyCode,
      currencyExponent: currencyExponent(req.groupCurrencyCode), accountingTimeZone: req.accountingTimeZone,
      accountingStartDate: req.accountingStartDate, createdAt: now, createdByUid: LOCAL_UID, ...(req.description && { description: req.description }) };
    await d.repo.upsertServerGroup(req.groupId, group);
    for (const p of req.participants) {
      const doc: ParticipantDoc = { ...stamp, ...p, effectiveFromDate: req.accountingStartDate, joiningPolicy: 'PROSPECTIVE',
        isActive: true, addedAt: now, addedByUid: LOCAL_UID };
      await d.repo.upsertServerParticipant(req.groupId, doc);
    }
    await joined(LOCAL_UID, req.groupId, 'owner');
    return { ok: true, value: { uid: LOCAL_UID, groupId: req.groupId } };
  }

  const actions = {
    ...createMembershipActions(d),
    ...createSettlementActions(d),
    // Owner only. A phone-only group changes here at once; a shared one reaches this phone through the group feed.
    // Blank clears it. The server normalizes too and rejects more than 3 lines or 200 characters.
    async setGroupDescription(groupId: string, text: string): Promise<CloudResult<null>> {
      if (isSample(groupId)) return { ok: false, code: 'INVALID_ARGUMENT' };
      const description = normalizeDescription(text);
      const local = await d.groups.groupDetail(LOCAL_UID, groupId);
      if (local) {
        const { description: _old, ...rest } = local.group;
        await d.repo.upsertServerGroup(groupId, { ...rest, ...(description !== null && { description }),
          revision: local.group.revision + 1, updatedAt: d.now(), updatedByUid: LOCAL_UID });
        return { ok: true, value: null };
      }
      const call = d.call;
      if (!call) return notConfigured;
      return runCloudCommand(d.session, async () => { await call(GROUP_CALLABLES.setDescription, { groupId, description }); return null; });
    },
    async createGroup(req: CreateGroupRequest): Promise<CloudResult<{ uid: string; groupId: string }>> {
      if (isSample(req.groupId)) return { ok: false, code: 'INVALID_ARGUMENT' };
      const call = d.call;
      if (!call) return createLocalGroup(req);
      return runCloudCommand(d.session, async (uid) => {
        const res = (await call(GROUP_CALLABLES.create, req)) as { revision: number; doc: GroupDoc };
        // Show it at once; the listeners deliver the same docs (same revision) shortly.
        await d.repo.upsertServerGroup(req.groupId, res.doc);
        for (const p of req.participants) {
          const doc: ParticipantDoc = {
            ...p,
            effectiveFromDate: req.accountingStartDate,
            joiningPolicy: 'PROSPECTIVE',
            addedAt: d.now(),
            addedByUid: uid,
            isActive: true,
            revision: 1,
            updatedAt: d.now(),
            updatedByUid: uid,
            // Same as the server's revision-1 doc, which therefore never replaces this one.
            ...(p.participantId === req.creatorParticipantId && { claimedByUid: uid }),
          };
          await d.repo.upsertServerParticipant(req.groupId, doc);
        }
        await joined(uid, req.groupId, 'owner');
        return { uid, groupId: req.groupId };
      });
    },

    async previewInvite(token: string): Promise<CloudResult<InvitePreview>> {
      const call = d.call;
      if (!call) return notConfigured;
      return runCloudCommand(d.session, async () => (await call(GROUP_CALLABLES.preview, { token })) as InvitePreview);
    },

    async redeemInvite(token: string): Promise<CloudResult<{ uid: string; groupId: string }>> {
      const call = d.call;
      if (!call) return notConfigured;
      return runCloudCommand(d.session, async (uid) => {
        const res = (await call(GROUP_CALLABLES.redeem, { token })) as { groupId: string; role: Role };
        await joined(uid, res.groupId, res.role);
        return { uid, groupId: res.groupId };
      });
    },

    // Only after the user confirmed "editor access only" (AT-043).
    async redeemLegacyCode(code: string): Promise<CloudResult<{ uid: string; groupId: string }>> {
      const call = d.call;
      if (!call) return notConfigured;
      return runCloudCommand(d.session, async (uid) => {
        const res = (await call(GROUP_CALLABLES.redeemLegacy, { code, confirmed: true })) as { groupId: string; role: Role };
        await joined(uid, res.groupId, res.role);
        return { uid, groupId: res.groupId };
      });
    },

    // Not deduplicated (the plain token is never stored server side), so the
    // sheet keeps the result and only calls again on an explicit "New link".
    async createInvite(groupId: string, opts: { participantId?: string; ttlHours?: number } = {}): Promise<CloudResult<{ inviteId: string; token: string; expiresAt: number }>> {
      if (isSample(groupId)) return { ok: false, code: 'INVALID_ARGUMENT' };
      const call = d.call;
      if (!call) return notConfigured;
      return runCloudCommand(d.session, async () => {
        const res = (await call(GROUP_CALLABLES.invite, { groupId, ...opts })) as { inviteId: string; token: string; expiresAt: number };
        return { inviteId: res.inviteId, token: res.token, expiresAt: res.expiresAt };
      });
    },

    // "Send again" on a person's invite: the old link stops working.
    async revokeInvite(groupId: string, inviteId: string): Promise<CloudResult<null>> {
      if (isSample(groupId)) return { ok: false, code: 'INVALID_ARGUMENT' };
      const call = d.call;
      if (!call) return notConfigured;
      return runCloudCommand(d.session, async () => {
        await call(GROUP_CALLABLES.revokeInvite, { groupId, inviteId });
        return null;
      });
    },

    async listInvites(groupId: string): Promise<CloudResult<InviteInfo[]>> {
      if (isSample(groupId)) return { ok: false, code: 'INVALID_ARGUMENT' };
      const call = d.call;
      if (!call) return notConfigured;
      return runCloudCommand(d.session, async () => (await call(GROUP_CALLABLES.listInvites, { groupId })) as InviteInfo[]);
    },

    // View-only report links. Like invites, the token exists only in the create response.
    async createGuestLink(groupId: string, ttlDays?: number): Promise<CloudResult<{ linkId: string; token: string; expiresAt: number }>> {
      if (isSample(groupId)) return { ok: false, code: 'INVALID_ARGUMENT' };
      const call = d.call;
      if (!call) return notConfigured;
      return runCloudCommand(d.session, async () => {
        const res = (await call(GROUP_CALLABLES.createGuestLink, { groupId, ...(ttlDays === undefined ? {} : { ttlDays }) })) as { linkId: string; token: string; expiresAt: number };
        return { linkId: res.linkId, token: res.token, expiresAt: res.expiresAt };
      });
    },

    async listGuestLinks(groupId: string): Promise<CloudResult<GuestLinkInfo[]>> {
      if (isSample(groupId)) return { ok: false, code: 'INVALID_ARGUMENT' };
      const call = d.call;
      if (!call) return notConfigured;
      return runCloudCommand(d.session, async () => (await call(GROUP_CALLABLES.listGuestLinks, { groupId })) as GuestLinkInfo[]);
    },

    async revokeGuestLink(groupId: string, linkId: string): Promise<CloudResult<null>> {
      if (isSample(groupId)) return { ok: false, code: 'INVALID_ARGUMENT' };
      const call = d.call;
      if (!call) return notConfigured;
      return runCloudCommand(d.session, async () => {
        await call(GROUP_CALLABLES.revokeGuestLink, { groupId, linkId });
        return null;
      });
    },

    // A READY photo as a data: URI (ADR-003). The URL is not a capability: the server reads it only for this phone's
    // own session with live group access (identity isolation item 11). We fetch the bytes ourselves because Android's
    // <Image> drops source.headers, so it would ask without our bearer token and get 401.
    async receiptUrl(groupId: string, receiptId: string): Promise<CloudResult<{ url: string }>> {
      if (isSample(groupId)) return { ok: false, code: 'INVALID_ARGUMENT' };
      const call = d.call;
      const authHeaders = d.authHeaders;
      const fetchBytes = d.fetch ?? globalThis.fetch;
      if (!call || !authHeaders) return notConfigured;
      return runCloudCommand(d.session, async () => {
        const target = (await call(RECEIPT_CALLABLES.read, { groupId, receiptId })) as { url: string; headers?: Record<string, string> };
        let res: Response;
        try { res = await fetchBytes(target.url, { headers: { ...target.headers, ...(await authHeaders()) } }); }
        catch { throw { details: { code: 'OFFLINE' } }; }
        if (!res.ok) throw { details: { code: res.status === 401 || res.status === 403 ? 'ACCESS_DENIED' : 'RECEIPT_UNAVAILABLE' } };
        const bytes = new Uint8Array(await res.arrayBuffer());
        let binary = '';
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return { url: `data:${res.headers.get('Content-Type') ?? 'image/jpeg'};base64,${btoa(binary)}` };
      });
    },

    // Who added, changed, deleted or restored what (src/domain/history.ts). Read live from the server, never cached.
    async history(groupId: string, opts: { expenseId?: string; beforeId?: number } = {}): Promise<CloudResult<HistoryPage>> {
      if (isSample(groupId)) return { ok: false, code: 'INVALID_ARGUMENT' };
      const call = d.call;
      if (!call) return notConfigured;
      // The whole group's activity also lists group-level events (renames); one expense's history never does.
      return runCloudCommand(d.session, async () => (await call(GROUP_CALLABLES.history, { groupId, ...opts, ...(!opts.expenseId && { groupEvents: GROUP_EVENTS_VERSION }) })) as HistoryPage);
    },

    // "This is me" (null: "I'm not in this list"). The person's new claimedByUid arrives through the feed; a member's
    // claim only waits for the owner (pendingParticipantId in the returned access doc), which the feed never carries.
    async linkSelf(groupId: string, participantId: string | null): Promise<CloudResult<AccessDoc>> {
      if (isSample(groupId)) return { ok: false, code: 'INVALID_ARGUMENT' };
      const call = d.call;
      if (!call) return notConfigured;
      return runCloudCommand(d.session, async () =>
        ((await call(GROUP_CALLABLES.linkSelf, { operationId: d.uuid(), groupId, participantId })) as { doc: AccessDoc }).doc);
    },

    // Read live: pending claims are not in the change feed.
    async listMembers(groupId: string): Promise<CloudResult<MemberList>> {
      if (isSample(groupId)) return { ok: false, code: 'INVALID_ARGUMENT' };
      const call = d.call;
      if (!call) return notConfigured;
      return runCloudCommand(d.session, async () => {
        const res = (await call(GROUP_CALLABLES.listMembers, { groupId })) as { members?: MemberLink[]; ownerParticipantIds?: string[] };
        return { members: res.members ?? [], ownerParticipantIds: res.ownerParticipantIds ?? [] };
      });
    },

    // The account-wide name (null: none set). Only a default for "your name" fields; it never renames a person in a group.
    async getProfileName(): Promise<CloudResult<string | null>> {
      const call = d.call;
      if (!call) return notConfigured;
      return runCloudCommand(d.session, async () => ((await call(GROUP_CALLABLES.getProfile, {})) as { displayName: string | null }).displayName);
    },

    async setProfileName(displayName: string): Promise<CloudResult<string | null>> {
      const call = d.call;
      if (!call) return notConfigured;
      return runCloudCommand(d.session, async () => ((await call(GROUP_CALLABLES.setProfile, { displayName })) as { displayName: string | null }).displayName);
    },

    // Which push topics this account gets (Settings > Notifications). Stored on the server, which sends the pushes.
    async getNotificationPrefs(): Promise<CloudResult<NotificationPrefs>> {
      const call = d.call;
      if (!call) return notConfigured;
      return runCloudCommand(d.session, async () => ((await call(GROUP_CALLABLES.getNotificationPrefs, {})) as { prefs: NotificationPrefs }).prefs);
    },

    // Sends only the topics changed; the answer is the full stored set.
    async setNotificationPrefs(prefs: Partial<NotificationPrefs>): Promise<CloudResult<NotificationPrefs>> {
      const call = d.call;
      if (!call) return notConfigured;
      return runCloudCommand(d.session, async () => ((await call(GROUP_CALLABLES.setNotificationPrefs, { prefs })) as { prefs: NotificationPrefs }).prefs);
    },

    // Owner answers a member's "this is me". Approving links them; the person's claimedByUid arrives through the feed.
    async resolveClaim(groupId: string, targetUid: string, approve: boolean): Promise<CloudResult<void>> {
      if (isSample(groupId)) return { ok: false, code: 'INVALID_ARGUMENT' };
      const call = d.call;
      if (!call) return notConfigured;
      return runCloudCommand(d.session, async () => {
        await call(GROUP_CALLABLES.resolveClaim, { operationId: d.uuid(), groupId, targetUid, approve });
      });
    },

    // Undo a delete from history. Online only: it needs the server's latest version to be safe.
    async restoreExpense(groupId: string, expenseId: string, expectedRevision: number): Promise<CloudResult<ExpenseDoc>> {
      if (isSample(groupId)) return { ok: false, code: 'INVALID_ARGUMENT' };
      const call = d.call;
      if (!call) return notConfigured;
      return runCloudCommand(d.session, async () => {
        const res = (await call(GROUP_CALLABLES.restore, { operationId: d.uuid(), groupId, expenseId, expectedRevision })) as { doc: ExpenseDoc };
        await d.repo.upsertServerExpense(res.doc);
        return res.doc;
      });
    },
  };
  return { ...actions, ...createSampleGroupActions(d, actions.createGroup) };
}

export type GroupActions = ReturnType<typeof createGroupActions>;
