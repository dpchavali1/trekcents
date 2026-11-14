// Group-level reads for Home and the Group screen, and this phone's list of
// groups (spec 2.3). Expense data still comes only through ./repo.
import type { Participant } from '../domain/allocate';
import type { LocalDate } from '../domain/dates';
import type { GroupDoc, ParticipantDoc, Role } from '../domain/schema';
import type { PersonalGroupInput } from '../domain/personalSpending';
import { summarize, suggestTransfers } from '../domain/settle';
import { balanceExpenses } from '../domain/pendingPayments';
import { confirmsOnServer } from './sample';
import { readCategories } from './categoryStore';
import { readParticipants, type Repo } from './repo';
import type { DataDeps, SqlDb } from './sql';

export type MembershipState = 'ACTIVE' | 'REVOKED' | 'REMOVED';

export interface HomeGroupCard {
  groupId: string;
  name: string;
  // Not shown on the card; Home search matches it too.
  description?: string;
  currencyCode: string;
  role: Role;
  revoked: boolean;
  archived: boolean;
  // Per phone, like archived: pinned groups sort first on Home.
  pinned: boolean;
  addedAt: number;
  peopleCount: number;
  // Includes changes saved on this phone but not yet confirmed (spec 2.2).
  totalMinor: number;
  latest: { description: string; expenseDate: LocalDate } | null;
  // This account's position, from the same summarize/suggestTransfers as the group's Dashboard. Null when the
  // account is not linked to a person in the group (or the group's numbers cannot be computed).
  myBalanceMinor: number | null;
  // Suggested payments that involve this account: `toPay` it sends, `toReceive` it gets.
  settlement: { toPay: number; toReceive: number } | null;
  pendingCount: number;
  attentionCount: number;
}

export interface GroupDetail {
  groupId: string;
  group: GroupDoc;
  role: Role;
  revoked: boolean;
  // Active participants sorted by name; inactive ones still count in history.
  participants: ParticipantDoc[];
}

export type RemoveResult = { ok: true } | { ok: false; pendingCount: number };

const UNSYNCED = `state != 'SYNCED'`;

export function createGroupStore(db: SqlDb, repo: Repo, deps: Pick<DataDeps, 'now'>) {
  // Includes this account's people still waiting to upload (Add person).
  const participantsOf = (groupId: string, uid: string | null): Promise<ParticipantDoc[]> => readParticipants(db, groupId, uid);

  async function setState(key: string, value: string) {
    await db.runAsync('INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [
      key,
      value,
    ]);
  }

  const api = {
    // From the user's own access doc. A removed group stays removed.
    async upsertMembership(uid: string, groupId: string, role: Role, revoked: boolean) {
      const state: MembershipState = revoked ? 'REVOKED' : 'ACTIVE';
      await db.runAsync(
        `INSERT INTO memberships (uid, group_id, role, state, updated_at, added_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (uid, group_id) DO UPDATE SET role = excluded.role, updated_at = excluded.updated_at,
           state = CASE WHEN memberships.state = 'REMOVED' THEN 'REMOVED' ELSE excluded.state END`,
        [uid, groupId, role, state, deps.now(), deps.now()],
      );
    },

    // The server no longer lists this group at all (deleted there): treated like a revoke, so the screen says
    // access was removed and the person chooses "Remove from phone". Nothing is deleted here.
    async goneFromServer(uid: string, groupId: string) {
      await db.runAsync(`UPDATE memberships SET state = 'REVOKED', updated_at = ? WHERE uid = ? AND group_id = ? AND state = 'ACTIVE'`, [
        deps.now(),
        uid,
        groupId,
      ]);
    },

    // An explicit create/join on this phone: shows the group again even if
    // it was removed earlier.
    async joinedOnThisPhone(uid: string, groupId: string, role: Role) {
      await db.runAsync(
        `INSERT INTO memberships (uid, group_id, role, state, updated_at, added_at) VALUES (?, ?, ?, 'ACTIVE', ?, ?)
         ON CONFLICT (uid, group_id) DO UPDATE SET role = excluded.role, state = 'ACTIVE', updated_at = excluded.updated_at,
           added_at = excluded.added_at, archived_at = NULL`,
        [uid, groupId, role, deps.now(), deps.now()],
      );
    },

    // Archive is per phone: it hides the group from the main list, nothing
    // is deleted or synced, and the group can be restored any time.
    async setArchived(uid: string, groupId: string, archived: boolean) {
      await db.runAsync('UPDATE memberships SET archived_at = ? WHERE uid = ? AND group_id = ?', [archived ? deps.now() : null, uid, groupId]);
    },

    // Pin is per phone too: it floats the group to the top of Home and is never synced.
    async setPinned(uid: string, groupId: string, pinned: boolean) {
      await db.runAsync('UPDATE memberships SET pinned_at = ? WHERE uid = ? AND group_id = ?', [pinned ? deps.now() : null, uid, groupId]);
    },

    async membershipState(uid: string, groupId: string): Promise<MembershipState | null> {
      const r = await db.getFirstAsync<{ state: MembershipState }>(
        'SELECT state FROM memberships WHERE uid = ? AND group_id = ?',
        [uid, groupId],
      );
      return r?.state ?? null;
    },

    // Groups whose content the listeners should follow.
    async activeGroupIds(uid: string): Promise<string[]> {
      const rows = await db.getAllAsync<{ group_id: string }>(
        `SELECT group_id FROM memberships WHERE uid = ? AND state = 'ACTIVE' ORDER BY group_id`,
        [uid],
      );
      return rows.map((r) => r.group_id);
    },

    // Picker metadata only, for the iOS Share Extension snapshot: no expenses, balances or people.
    async shareGroups(uid: string): Promise<Pick<HomeGroupCard, 'groupId' | 'name' | 'currencyCode' | 'role' | 'revoked' | 'archived'>[]> {
      const rows = await db.getAllAsync<{ group_id: string; role: Role; state: MembershipState; server_json: string; archived_at: number | null }>(
        `SELECT m.group_id, m.role, m.state, m.archived_at, g.server_json FROM memberships m
         JOIN groups g ON g.group_id = m.group_id
         WHERE m.uid = ? AND m.state != 'REMOVED' ORDER BY m.group_id`,
        [uid],
      );
      return rows.map((r) => {
        const group = JSON.parse(r.server_json) as GroupDoc;
        return { groupId: r.group_id, name: group.name, currencyCode: group.groupCurrencyCode, role: r.role, revoked: r.state === 'REVOKED', archived: r.archived_at != null };
      });
    },

    async homeCards(uid: string): Promise<HomeGroupCard[]> {
      const rows = await db.getAllAsync<{ group_id: string; role: Role; state: MembershipState; server_json: string; added_at: number; archived_at: number | null; pinned_at: number | null }>(
        `SELECT m.group_id, m.role, m.state, m.added_at, m.archived_at, m.pinned_at, g.server_json FROM memberships m
         JOIN groups g ON g.group_id = m.group_id
         WHERE m.uid = ? AND m.state != 'REMOVED'`,
        [uid],
      );
      const cards: HomeGroupCard[] = [];
      for (const r of rows) {
        const group = JSON.parse(r.server_json) as GroupDoc;
        const everyone = await participantsOf(r.group_id, uid);
        const people = everyone.filter((p) => p.isActive);
        const views = await repo.listExpenses(uid, r.group_id);
        const live = views.filter((v) => !v.deleted);
        const last = live[live.length - 1]; // listExpenses is date-ascending
        const pending = await repo.pendingGroupChanges(uid, r.group_id);
        let myBalanceMinor: number | null = null;
        let settlement: HomeGroupCard['settlement'] = null;
        const me = everyone.find((p) => p.claimedByUid === uid);
        // The card's total is the group screen's "Total spent": repayments are not spending, so use the summary's total.
        let totalMinor = live.reduce((s, v) => s + v.expense.convertedGroupAmountMinor, 0);
        let summary: ReturnType<typeof summarize> | null = null;
        try {
          // Same rule as the group Overview: a payment someone else must confirm doesn't count until they do.
          summary = summarize(balanceExpenses(views, uid, everyone, confirmsOnServer(r.group_id, group), r.role === 'owner').expenses, everyone, group.accountingStartDate);
          totalMinor = summary.totalMinor;
        } catch { /* an expense the summary cannot read: fall back to the plain sum */ }
        if (me && summary && r.state !== 'REVOKED') {
          try {
            const { people: totals } = summary;
            const transfers = suggestTransfers(totals);
            myBalanceMinor = totals.get(me.participantId)?.balanceMinor ?? 0;
            settlement = {
              toPay: transfers.filter((x) => x.fromParticipantId === me.participantId).length,
              toReceive: transfers.filter((x) => x.toParticipantId === me.participantId).length,
            };
          } catch { /* an expense the summary cannot read: show the card without a position */ }
        }
        cards.push({
          groupId: r.group_id,
          name: group.name,
          ...(group.description && { description: group.description }),
          currencyCode: group.groupCurrencyCode,
          role: r.role,
          revoked: r.state === 'REVOKED',
          archived: r.archived_at != null,
          pinned: r.pinned_at != null,
          addedAt: r.added_at,
          peopleCount: people.length,
          totalMinor,
          latest: last ? { description: last.expense.description, expenseDate: last.expense.expenseDate } : null,
          myBalanceMinor,
          settlement,
          pendingCount: pending.pendingCount,
          attentionCount: pending.attentionCount,
        });
      }
      // Pinned first, then newest first; revoked groups sink to the bottom.
      return cards.sort((a, b) => Number(a.revoked) - Number(b.revoked) || Number(b.pinned) - Number(a.pinned) || b.addedAt - a.addedAt || a.name.localeCompare(b.name));
    },

    // Everything the personal spending dashboard needs, for the groups this account is linked to. A custom
    // category's id is group-specific, so it is replaced by its label to let the same name add up across groups.
    async personalInputs(uid: string): Promise<PersonalGroupInput[]> {
      const rows = await db.getAllAsync<{ group_id: string; server_json: string }>(
        `SELECT m.group_id, g.server_json FROM memberships m JOIN groups g ON g.group_id = m.group_id
         WHERE m.uid = ? AND m.state = 'ACTIVE'`,
        [uid],
      );
      const inputs: PersonalGroupInput[] = [];
      for (const r of rows) {
        const group = JSON.parse(r.server_json) as GroupDoc;
        const participants = await participantsOf(r.group_id, uid);
        const categoryLabels = new Map((await readCategories(db, uid, r.group_id)).map((c) => [c.categoryId, c.label]));
        const views = await repo.listExpenses(uid, r.group_id);
        inputs.push({
          groupId: r.group_id,
          name: group.name,
          currencyCode: group.groupCurrencyCode,
          accountingStartDate: group.accountingStartDate,
          myParticipantId: participants.find((p) => p.claimedByUid === uid)?.participantId ?? null,
          participants,
          expenses: views.filter((v) => !v.deleted).map((v) => v.expense),
          categoryLabels,
        });
      }
      return inputs;
    },

    async groupDetail(uid: string, groupId: string): Promise<GroupDetail | null> {
      const r = await db.getFirstAsync<{ role: Role; state: MembershipState; server_json: string }>(
        `SELECT m.role, m.state, g.server_json FROM memberships m JOIN groups g ON g.group_id = m.group_id
         WHERE m.uid = ? AND m.group_id = ? AND m.state != 'REMOVED'`,
        [uid, groupId],
      );
      if (!r) return null;
      return {
        groupId,
        group: JSON.parse(r.server_json) as GroupDoc,
        role: r.role,
        revoked: r.state === 'REVOKED',
        participants: await participantsOf(groupId, uid),
      };
    },

    // Allocation needs every participant, active or not, for old expenses.
    async allocationParticipants(groupId: string): Promise<Participant[]> {
      return participantsOf(groupId, null);
    },

    // "Remove from this phone" (spec 2.3): never silently drops unsent
    // changes; the caller must confirm discarding them (spec 6.4).
    async removeFromPhone(uid: string, groupId: string, opts: { discardPending?: boolean } = {}): Promise<RemoveResult> {
      let result: RemoveResult = { ok: true };
      await db.withExclusiveTransactionAsync(async (txn) => {
        const pending = await txn.getFirstAsync<{ n: number }>(
          `SELECT (SELECT COUNT(*) FROM sync_outbox WHERE uid = ? AND group_id = ? AND ${UNSYNCED})
            + (SELECT COUNT(*) FROM receipt_local r WHERE r.uid = ? AND r.group_id = ?
              AND NOT EXISTS (SELECT 1 FROM sync_outbox o WHERE o.uid = r.uid AND o.group_id = r.group_id
                AND o.entity_type = 'expense' AND o.entity_id = r.expense_id AND o.state != 'SYNCED')) AS n`,
          [uid, groupId, uid, groupId],
        );
        const n = pending?.n ?? 0;
        if (n > 0 && !opts.discardPending) {
          result = { ok: false, pendingCount: n };
          return;
        }
        await txn.runAsync(
          `INSERT INTO memberships (uid, group_id, role, state, updated_at) VALUES (?, ?, 'viewer', 'REMOVED', ?)
           ON CONFLICT (uid, group_id) DO UPDATE SET state = 'REMOVED', updated_at = excluded.updated_at`,
          [uid, groupId, deps.now()],
        );
        await txn.runAsync('DELETE FROM sync_outbox WHERE uid = ? AND group_id = ?', [uid, groupId]);
        await txn.runAsync('DELETE FROM receipt_local WHERE uid = ? AND group_id = ?', [uid, groupId]);
        await txn.runAsync('DELETE FROM category_local WHERE uid = ? AND group_id = ?', [uid, groupId]);
        await txn.runAsync('DELETE FROM recurring_local WHERE uid = ? AND group_id = ?', [uid, groupId]);
        await txn.runAsync('DELETE FROM participant_local WHERE uid = ? AND group_id = ?', [uid, groupId]);
        // Shared caches go only when no other account on this phone still shows the group.
        const others = await txn.getFirstAsync<{ n: number }>(
          `SELECT COUNT(*) AS n FROM memberships WHERE group_id = ? AND uid != ? AND state != 'REMOVED'`,
          [groupId, uid],
        );
        if (!others?.n) {
          for (const table of ['expenses', 'participants', 'receipts', 'category_settings', 'recurring', 'request_results', 'groups']) {
            await txn.runAsync(`DELETE FROM ${table} WHERE group_id = ?`, [groupId]);
          }
          await txn.runAsync(`DELETE FROM sync_state WHERE key LIKE ? OR key IN (?, ?)`, [`rate:${groupId}:%`, `cursor:${groupId}`, `members:${groupId}`]);
        }
      });
      return result;
    },

    // "Remember the last payer" within a group (spec 2.1).
    async lastPayer(uid: string, groupId: string): Promise<string | null> {
      const r = await db.getFirstAsync<{ value: string }>('SELECT value FROM sync_state WHERE key = ?', [
        `lastPayer:${uid}:${groupId}`,
      ]);
      return r?.value ?? null;
    },

    async setLastPayer(uid: string, groupId: string, participantId: string) {
      await setState(`lastPayer:${uid}:${groupId}`, participantId);
    },

    // Rate memory (spec 5.1): the last rate saved on an expense, keyed by
    // group and paid currency (the group currency is fixed per group). It
    // only pre-fills future entries; saved expenses keep their own rate.
    async lastRate(groupId: string, fromCurrencyCode: string): Promise<string | null> {
      const r = await db.getFirstAsync<{ value: string }>('SELECT value FROM sync_state WHERE key = ?', [
        `rate:${groupId}:${fromCurrencyCode}`,
      ]);
      return r?.value ?? null;
    },

    async setLastRate(groupId: string, fromCurrencyCode: string, rate: string) {
      await setState(`rate:${groupId}:${fromCurrencyCode}`, rate);
    },

    // "Which one is you?" was answered "Not in this list" on this phone; don't ask again.
    async whoAskDismissed(uid: string, groupId: string): Promise<boolean> {
      const r = await db.getFirstAsync<{ value: string }>('SELECT value FROM sync_state WHERE key = ?', [`whoAsk:${uid}:${groupId}`]);
      return r?.value === 'dismissed';
    },

    async dismissWhoAsk(uid: string, groupId: string) {
      await setState(`whoAsk:${uid}:${groupId}`, 'dismissed');
    },
  };
  return api;
}

export type GroupStore = ReturnType<typeof createGroupStore>;
