// Mutation audit (docs/MUTATION_AUDIT.md): every command in CALLS is classified here, needs a sign-in, and each group-scoped
// one refuses an account outside the group (and, for writes, a viewer) without changing a row. Retry semantics are pinned for the
// commands that have no operationId.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { CALLS } from '../src/index';
import { repaymentFields } from '../../src/domain/repayment';

let n = Math.floor(Math.random() * 1e7);
const next = () => ++n;
interface User { uid: string; token: string; ip: string }
async function user(): Promise<User> {
  const ip = `10.${(next() >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
  const r = await SELF.fetch('https://api.test/v1/auth/register', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: '{}' });
  const d = ((await r.json()) as any).data;
  return { uid: d.uid, token: d.accessToken, ip };
}
async function http(u: User, name: string, body: unknown) {
  const r = await SELF.fetch(`https://api.test/v1/call/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip }, body: JSON.stringify(body) });
  const j = (await r.json()) as any;
  return { status: r.status, data: j.data, code: j.error?.details?.code as string | undefined };
}
// Feature-gated commands answer INVALID_ARGUMENT before any access check while their flag is off, so the matrix runs the
// handlers directly with the flags on.
const on = { ...env, FEATURES_ON: 'advancedSplits,recurringExpenses,settlementRequests,guestLinks' };
async function direct(u: User, name: string, body: unknown): Promise<{ ok: boolean; code?: string; data?: any }> {
  try { return { ok: true, data: await CALLS[name](on, u.uid, body, Date.now(), u.ip, 'https://api.test') }; }
  catch (e: any) { return { ok: false, code: e?.details?.code ?? e?.code ?? String(e) }; }
}
const op = () => `op-${next()}`;
const one = async (sql: string, ...b: unknown[]) => await env.DB.prepare(sql).bind(...b).first<any>();

// How each command is protected. 'group' = needs a role in body.groupId; 'request' = finds its group through a request id;
// 'self' = acts only on the caller's own account; 'token' = authority is a secret in the body.
const KIND: Record<string, 'group' | 'request' | 'self' | 'token'> = {
  v2CreateGroup: 'self', v2AddParticipant: 'group', v2UpdateParticipant: 'group', v2RevokeAccess: 'group', v2LinkSelf: 'group',
  v2GetProfile: 'self', v2SetProfile: 'self', v2GetNotificationPrefs: 'self', v2SetNotificationPrefs: 'self', v2SetLink: 'group', v2ResolveClaim: 'group', v2ListMembers: 'group', v2SetClaimApproval: 'group',
  v2CreateExpense: 'group', v2UpdateExpense: 'group', v2DeleteExpense: 'group', v2RestoreExpense: 'group', v2GetHistory: 'group',
  v2IssueReceiptUpload: 'group', v2GetReceiptUrl: 'group', v2CreateCategory: 'group', v2UpdateCategory: 'group', v2SetCategoryOverride: 'group',
  v2CreateRecurring: 'group', v2UpdateRecurring: 'group', v2CreateSettlementRequest: 'group', v2DismissSettlementRequest: 'group', v2ListSettlementRequests: 'self',
  v2CreateWebLinkCode: 'self', v2RecoverAccount: 'token', v2StartEmailEnroll: 'self', v2VerifyEmailEnroll: 'self', v2GetSignInMethods: 'self',
  v2RegisterPushToken: 'self', v2UnregisterPushToken: 'self', v2OpenPushRef: 'token',
  v2PreviewMembership: 'group', v2LeaveGroup: 'group', v2DeleteGroup: 'group', v2RemoveMember: 'group', v2ProposeResolution: 'group',
  v2RespondToRequest: 'request', v2ConfirmPaymentAsOwner: 'request', v2CancelRequest: 'request', v2ListRequests: 'group', v2TransferOwnership: 'group',
  v2ClaimOwnership: 'group', v2SetApprovalRequired: 'group', v2RenameGroup: 'group', v2SetGroupDescription: 'group', v2RequestExpenseChange: 'group', v2RequestParticipantChange: 'group', v2DeleteAccount: 'self',
  v2CreateGuestLink: 'group', v2ListGuestLinks: 'group', v2RevokeGuestLink: 'group',
  v2CreateInvite: 'group', v2ListInvites: 'group', v2RevokeInvite: 'group', v2PreviewInvite: 'token', v2RedeemInvite: 'token', v2RedeemLegacyCode: 'token',
};
const DENIED = ['ACCESS_DENIED', 'ACCESS_REVOKED', 'ROLE_FORBIDDEN', 'NOT_ELIGIBLE'];

const exp = (id: string, more: object = {}) => ({
  expenseId: id, description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'pA', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['pA', 'pB'],
  originalCurrencyCode: 'INR', originalAmountMinor: 30000, originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY',
  rateEnteredAt: 1700000000000, convertedGroupAmountMinor: 30000, categoryId: 'food', categorySource: 'AUTO', ...more,
});

// Alice owns the group, Bob is an editor (pB), Vic a viewer; Eve belongs to another group only.
async function fixture() {
  const alice = await user(); const bob = await user(); const vic = await user(); const eve = await user();
  const g = `ma-${next()}`; const g2 = `ma-${next()}`;
  const make = (u: User, id: string, who: string) => http(u, 'v2CreateGroup', { operationId: op(), groupId: id, name: 'Goa', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata',
    accountingStartDate: '2026-01-01', participants: [{ participantId: who, displayName: who }, ...(who === 'pA' ? [{ participantId: 'pB', displayName: 'Bala' }, { participantId: 'pC', displayName: 'Chitra' }] : [])], creatorParticipantId: who });
  expect((await make(alice, g, 'pA')).status).toBe(200);
  expect((await make(eve, g2, 'pE')).status).toBe(200);
  for (const [u, role] of [[bob, 'editor'], [vic, 'viewer']] as const) {
    const inv = await http(alice, 'v2CreateInvite', { groupId: g, role });
    expect((await http(u, 'v2RedeemInvite', { token: inv.data.token })).status).toBe(200);
  }
  expect((await http(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: bob.uid, participantId: 'pB' })).status).toBe(200);
  expect((await http(bob, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pB' })).status).toBe(200);
  expect((await http(alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('e1') })).status).toBe(200);
  const cat = await direct(alice, 'v2CreateCategory', { operationId: op(), groupId: g, categoryId: 'c1', label: 'Souvenirs' });
  const rec = await direct(alice, 'v2CreateRecurring', { operationId: op(), groupId: g, recurring: { recurringId: 'r1', description: 'Rent', originalAmountMinor: 2000000, originalCurrencyCode: 'INR', payerParticipantId: 'pA',
    splitMode: 'AUTO_ELIGIBLE', categoryId: 'stay', frequency: 'MONTHLY', interval: 1, startDate: '2026-11-01', endDate: null, doneThrough: null } });
  const sr = await direct(alice, 'v2CreateSettlementRequest', { operationId: op(), groupId: g, fromParticipantId: 'pB', toParticipantId: 'pA', amountMinor: 100, currencyCode: 'INR' });
  const invite = await http(alice, 'v2CreateInvite', { groupId: g, role: 'editor' });
  const guest = await direct(alice, 'v2CreateGuestLink', { groupId: g });
  const pending = await direct(bob, 'v2RequestParticipantChange', { operationId: op(), groupId: g, kind: 'update', participant: { participantId: 'pC', expectedRevision: 1, effectiveFromDate: '2026-03-01' } });
  expect([cat.ok, rec.ok, sr.ok, guest.ok]).toEqual([true, true, true, true]);
  return { alice, bob, vic, eve, g, g2, requestId: pending.data.requestId as string, overrideId: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('uber')))).map((b) => b.toString(16).padStart(2, '0')).join(''), inviteId: invite.data.inviteId as string, linkId: guest.data.linkId as string, settlementId: (sr.data.doc?.requestId ?? sr.data.requestId) as string };
}

// One well-formed call per group-scoped command, naming ids that exist in the group so only authorization can refuse it.
function bodies(f: Awaited<ReturnType<typeof fixture>>): Record<string, unknown> {
  const { g, bob } = f; const o = () => ({ operationId: op(), groupId: g });
  return {
    v2AddParticipant: { ...o(), participantId: 'pZ', displayName: 'Zed', joiningPolicy: 'PROSPECTIVE', effectiveFromDate: '2026-03-01' },
    v2UpdateParticipant: { ...o(), participantId: 'pC', expectedRevision: 1, displayName: 'Hijacked' },
    v2RevokeAccess: { ...o(), targetUid: bob.uid },
    v2LinkSelf: { ...o(), participantId: 'pC' },
    v2SetLink: { ...o(), targetUid: bob.uid, participantId: 'pC' },
    v2ResolveClaim: { ...o(), targetUid: bob.uid, approve: true },
    v2ListMembers: { groupId: g },
    v2SetClaimApproval: { groupId: g, enabled: true },
    v2CreateExpense: { ...o(), expense: exp('x1') },
    v2UpdateExpense: { ...o(), expectedRevision: 1, expense: exp('e1', { description: 'Hijacked' }) },
    v2DeleteExpense: { ...o(), expenseId: 'e1', expectedRevision: 1 },
    v2RestoreExpense: { ...o(), expenseId: 'e1', expectedRevision: 2 },
    v2GetHistory: { groupId: g },
    v2IssueReceiptUpload: { groupId: g, expenseId: 'e1', receiptId: 'r1', sha256: 'a'.repeat(64), byteSize: 1000 },
    v2GetReceiptUrl: { groupId: g, receiptId: 'r1' },
    v2CreateCategory: { ...o(), categoryId: 'c9', label: 'Hijacked' },
    v2UpdateCategory: { ...o(), categoryId: 'c1', expectedRevision: 1, label: 'Hijacked' },
    v2SetCategoryOverride: { ...o(), overrideId: f.overrideId, phrase: 'uber', categoryId: 'food', expectedRevision: 0 },
    v2CreateRecurring: { ...o(), recurring: { recurringId: 'r9', description: 'Hijacked', originalAmountMinor: 100, originalCurrencyCode: 'INR', payerParticipantId: 'pA', splitMode: 'AUTO_ELIGIBLE',
      categoryId: 'stay', frequency: 'MONTHLY', interval: 1, startDate: '2026-11-01', endDate: null, doneThrough: null } },
    v2UpdateRecurring: { ...o(), recurringId: 'r1', expectedRevision: 1, recurring: { recurringId: 'r1', description: 'Hijacked', originalAmountMinor: 100, originalCurrencyCode: 'INR', payerParticipantId: 'pA',
      splitMode: 'AUTO_ELIGIBLE', categoryId: 'stay', frequency: 'MONTHLY', interval: 1, startDate: '2026-11-01', endDate: null, doneThrough: null } },
    v2CreateSettlementRequest: { ...o(), fromParticipantId: 'pB', toParticipantId: 'pA', amountMinor: 5, currencyCode: 'INR' },
    v2DismissSettlementRequest: { ...o(), requestId: f.settlementId },
    v2PreviewMembership: { groupId: g, targetUid: bob.uid },
    v2LeaveGroup: o(),
    v2DeleteGroup: o(),
    v2RemoveMember: { ...o(), targetUid: bob.uid },
    v2ProposeResolution: { ...o(), targetUid: bob.uid, method: 'WRITE_OFF', version: 1 },
    v2RespondToRequest: { operationId: op(), requestId: f.requestId, approve: true },
    v2CancelRequest: { operationId: op(), requestId: f.requestId },
    v2ConfirmPaymentAsOwner: { operationId: op(), requestId: f.requestId },
    v2ListRequests: { groupId: g },
    v2TransferOwnership: { ...o(), successorUid: bob.uid },
    v2ClaimOwnership: o(),
    v2SetApprovalRequired: { groupId: g, enabled: true },
    v2RenameGroup: { groupId: g, name: 'Hijacked' },
    v2SetGroupDescription: { groupId: g, description: 'Hijacked' },
    v2RequestExpenseChange: { ...o(), expenseId: 'e1', expectedRevision: 1, kind: 'delete' },
    v2RequestParticipantChange: { ...o(), kind: 'update', participant: { participantId: 'pC', expectedRevision: 1, effectiveFromDate: '2026-03-02' } },
    v2CreateGuestLink: { groupId: g },
    v2ListGuestLinks: { groupId: g },
    v2RevokeGuestLink: { groupId: g, linkId: f.linkId },
    v2CreateInvite: { groupId: g, role: 'editor' },
    v2ListInvites: { groupId: g },
    v2RevokeInvite: { groupId: g, inviteId: f.inviteId },
  };
}
// Read-only commands: refused for outsiders too, but a viewer may call them.
const READS = new Set(['v2ListMembers', 'v2GetHistory', 'v2GetReceiptUrl', 'v2PreviewMembership', 'v2ListRequests', 'v2ListGuestLinks', 'v2ListInvites']);
// Viewers may read these; the link and invite lists are for people who can create them.
const VIEWER_READS = ['v2ListMembers', 'v2GetHistory', 'v2GetReceiptUrl', 'v2PreviewMembership', 'v2ListRequests'];

async function snapshot(g: string) {
  const counts: Record<string, unknown> = {};
  for (const t of ['audit', 'changes', 'expenses', 'participants', 'access', 'invites', 'guest_links', 'change_requests', 'recurring', 'categories', 'category_overrides', 'receipts', 'operations', 'settlement_requests']) {
    counts[t] = (await one(`SELECT COUNT(*) c, COALESCE(SUM(revision), 0) r FROM ${t} WHERE group_id = ?`, g).catch(() => one(`SELECT COUNT(*) c FROM ${t} WHERE group_id = ?`, g)));
  }
  counts.group = await one('SELECT revision, next_seq, approval_required, claim_approval_required FROM groups WHERE group_id = ?', g).catch(() => one('SELECT revision, next_seq FROM groups WHERE group_id = ?', g));
  return JSON.stringify(counts);
}

describe('mutation audit: every command is classified and needs a sign-in', () => {
  it('KIND lists exactly the commands in CALLS', () => {
    expect(Object.keys(KIND).sort()).toEqual(Object.keys(CALLS).sort());
  });

  it('refuses every command without a bearer token, and with a garbage one', async () => {
    for (const name of Object.keys(CALLS)) {
      for (const headers of [{}, { Authorization: 'Bearer not-a-token' }] as Record<string, string>[]) {
        const r = await SELF.fetch(`https://api.test/v1/call/${name}`, { method: 'POST', headers: { 'CF-Connecting-IP': '203.0.113.9', ...headers }, body: '{}' });
        expect([name, r.status]).toEqual([name, 401]);
      }
    }
  });
});

describe('mutation audit: group-scoped commands', () => {
  it('an account outside the group is refused by every command and nothing changes', async () => {
    const f = await fixture();
    const before = await snapshot(f.g);
    const failures: string[] = [];
    for (const [name, body] of Object.entries(bodies(f))) {
      const r = await direct(f.eve, name, body);
      if (r.ok || !DENIED.includes(r.code ?? '')) failures.push(`${name}: ${r.ok ? 'SUCCEEDED' : r.code}`);
    }
    expect(failures).toEqual([]);
    expect(await snapshot(f.g)).toBe(before);
    // Eve's own group is untouched by the same loop (the ids above never named it).
    expect((await one('SELECT COUNT(*) c FROM audit WHERE group_id = ?', f.g2)).c).toBe(1);
  });

  it('the bodies are well formed: the owner is not refused with INVALID_ARGUMENT by any of them', async () => {
    const f = await fixture();
    const bad: string[] = [];
    for (const name of Object.keys(bodies(f)).filter((k) => !['v2DeleteGroup', 'v2RemoveMember', 'v2RevokeAccess', 'v2TransferOwnership', 'v2LeaveGroup', 'v2ClaimOwnership'].includes(k))) {
      const r = await direct(f.alice, name, bodies(f)[name]);
      if (!r.ok && r.code === 'INVALID_ARGUMENT') bad.push(name);
    }
    expect(bad).toEqual([]);
  });

  it('a viewer cannot write; reads stay open to them', async () => {
    const f = await fixture();
    const before = await snapshot(f.g);
    const failures: string[] = [];
    for (const [name, body] of Object.entries(bodies(f))) {
      if (READS.has(name) || ['v2LeaveGroup', 'v2LinkSelf', 'v2RespondToRequest', 'v2CancelRequest', 'v2CreateInvite', 'v2CreateGuestLink', 'v2RevokeGuestLink', 'v2RevokeInvite', 'v2DismissSettlementRequest'].includes(name)) continue;
      const r = await direct(f.vic, name, body);
      if (r.ok || !DENIED.includes(r.code ?? '')) failures.push(`${name}: ${r.ok ? 'SUCCEEDED' : r.code}`);
    }
    expect(failures).toEqual([]);
    expect(await snapshot(f.g)).toBe(before);
    for (const name of VIEWER_READS) { // the receipt in the body does not exist: anything but an access refusal is fine
      const r = await direct(f.vic, name, name === 'v2PreviewMembership' ? { groupId: f.g } : bodies(f)[name]); // others' previews are owner-only
      expect([name, r.ok || !DENIED.includes(r.code ?? '')]).toEqual([name, true]);
    }
    for (const name of ['v2ListGuestLinks', 'v2ListInvites']) expect([name, (await direct(f.vic, name, bodies(f)[name])).code]).toEqual([name, 'ROLE_FORBIDDEN']);
  });

  it('an editor cannot use the owner-only commands', async () => {
    const f = await fixture();
    const before = await snapshot(f.g);
    const failures: string[] = [];
    for (const name of ['v2RevokeAccess', 'v2SetLink', 'v2ResolveClaim', 'v2SetClaimApproval', 'v2DeleteGroup', 'v2RemoveMember', 'v2TransferOwnership', 'v2SetApprovalRequired', 'v2RenameGroup', 'v2SetGroupDescription', 'v2ConfirmPaymentAsOwner']) {
      const body = bodies(f)[name] as Record<string, unknown>;
      const r = await direct(f.bob, name, name === 'v2TransferOwnership' ? { ...body, successorUid: f.bob.uid } : 'targetUid' in body ? { ...body, targetUid: f.alice.uid } : body);
      if (r.ok || !DENIED.includes(r.code ?? '')) failures.push(`${name}: ${r.ok ? 'SUCCEEDED' : r.code}`);
    }
    expect(failures).toEqual([]);
    expect(await snapshot(f.g)).toBe(before);
  });

  it('a request id from another group is not enough: the caller needs access to that request\'s group', async () => {
    const f = await fixture();
    for (const name of ['v2RespondToRequest', 'v2CancelRequest', 'v2ConfirmPaymentAsOwner']) {
      const r = await direct(f.eve, name, name === 'v2RespondToRequest' ? { operationId: op(), requestId: f.requestId, approve: true } : { operationId: op(), requestId: f.requestId });
      expect([name, r.code]).toEqual([name, 'ACCESS_DENIED']);
    }
    expect((await direct(f.eve, 'v2RespondToRequest', { operationId: op(), requestId: 'no-such-request', approve: true })).code).toBe('ACCESS_DENIED'); // same answer: no oracle for ids
  });
});

describe('mutation audit: retries of commands without an operationId', () => {
  it('revoking an invite or a guest link twice is a no-op the second time', async () => {
    const f = await fixture();
    const inv = await http(f.alice, 'v2CreateInvite', { groupId: f.g, role: 'viewer' });
    expect((await http(f.alice, 'v2RevokeInvite', { groupId: f.g, inviteId: inv.data.inviteId })).status).toBe(200);
    const at = (await one('SELECT revoked_at r FROM invites WHERE invite_id = ?', inv.data.inviteId)).r;
    const audits = (await one("SELECT COUNT(*) c FROM audit WHERE group_id = ? AND type = 'INVITE_REVOKED'", f.g)).c;
    await new Promise((r) => setTimeout(r, 5));
    expect((await http(f.alice, 'v2RevokeInvite', { groupId: f.g, inviteId: inv.data.inviteId })).status).toBe(200);
    expect((await one('SELECT revoked_at r FROM invites WHERE invite_id = ?', inv.data.inviteId)).r).toBe(at);
    expect((await one("SELECT COUNT(*) c FROM audit WHERE group_id = ? AND type = 'INVITE_REVOKED'", f.g)).c).toBe(audits);
    const link = await direct(f.alice, 'v2CreateGuestLink', { groupId: f.g });
    await direct(f.alice, 'v2RevokeGuestLink', { groupId: f.g, linkId: link.data.linkId });
    const a2 = (await one("SELECT COUNT(*) c FROM audit WHERE group_id = ? AND type = 'GUEST_LINK_REVOKED'", f.g)).c;
    expect((await direct(f.alice, 'v2RevokeGuestLink', { groupId: f.g, linkId: link.data.linkId })).ok).toBe(true);
    expect((await one("SELECT COUNT(*) c FROM audit WHERE group_id = ? AND type = 'GUEST_LINK_REVOKED'", f.g)).c).toBe(a2);
  });

  it('createInvite and createGuestLink are not idempotent by design: each call is a new, separately revocable link', async () => {
    const f = await fixture();
    const a = await http(f.alice, 'v2CreateInvite', { groupId: f.g, role: 'editor' });
    const b = await http(f.alice, 'v2CreateInvite', { groupId: f.g, role: 'editor' });
    expect(a.data.token).not.toBe(b.data.token);
    expect(a.data.inviteId).not.toBe(b.data.inviteId);
  });

  it('cancelling a request twice returns the same cancelled request', async () => {
    const f = await fixture();
    expect((await http(f.alice, 'v2SetApprovalRequired', { groupId: f.g, enabled: true })).status).toBe(200);
    const ask = await http(f.bob, 'v2RequestExpenseChange', { operationId: op(), groupId: f.g, expenseId: 'e1', expectedRevision: 1, kind: 'delete' });
    const rid = ask.data.requestId as string;
    expect(ask.data.status).toBe('pending');
    const first = await http(f.bob, 'v2CancelRequest', { operationId: op(), requestId: rid });
    const second = await http(f.bob, 'v2CancelRequest', { operationId: op(), requestId: rid });
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(second.data).toEqual(first.data);
    expect((await one("SELECT COUNT(*) c FROM audit WHERE group_id = ? AND type = 'REQUEST_CANCELLED'", f.g)).c).toBe(1);
  });

  it('deleting the account twice: the second call is refused as signed-out, not an error that leaks state', async () => {
    const solo = await user();
    expect((await http(solo, 'v2DeleteAccount', { confirm: true })).data.deleted).toBe(true);
    const again = await http(solo, 'v2DeleteAccount', { confirm: true });
    expect([again.status, again.code]).toEqual([401, 'AUTH_REQUIRED']);
  });

  it('a repayment retried under the same operation id is stored once', async () => {
    const f = await fixture();
    const body = { operationId: op(), groupId: f.g, expense: { expenseId: 'rp1', ...repaymentFields({ from: 'pB', to: 'pA', amountMinor: 100, currencyCode: 'INR', date: '2026-02-02', note: 'x', now: 5 }) } };
    const a = await http(f.alice, 'v2CreateExpense', body);
    const b = await http(f.alice, 'v2CreateExpense', body);
    expect(b.data).toEqual(a.data);
    expect((await one('SELECT COUNT(*) c FROM expenses WHERE group_id = ? AND expense_id = ?', f.g, 'rp1')).c).toBe(1);
  });
});
