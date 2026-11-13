import { env, SELF } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { createGroup } from '../src/groups';
import { createExpense } from '../src/expenses';
import { createGuestLink, guestPage, listGuestLinks, revokeGuestLink } from '../src/guestLinks';
import { issueReceiptUpload, uploadReceipt } from '../src/receipts';
import { register } from '../src/auth';
import { repaymentFields } from '../../src/domain/repayment';
import { raceBeforeWrite } from './race';
import { deleteAccount, requestExpenseChange, requestParticipantChange, respondToRequest } from '../src/membership';
import { setNotificationPrefs } from '../src/notificationPrefs';
import { createInvite, listInvites, revokeInvite } from '../src/invites';

const now = 1_795_000_000_000;
const op = () => crypto.randomUUID();
const ledger = (expenseId: string, extra: object = {}) => ({
  expenseId, description: 'Dinner', expenseDate: '2026-10-02', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE',
  originalCurrencyCode: 'INR', originalAmountMinor: 12000, originalCurrencyExponent: 2, rateToGroupCurrency: '1',
  rateSource: 'SAME_CURRENCY', rateEnteredAt: 1, convertedGroupAmountMinor: 12000, categoryId: 'food', categorySource: 'AUTO',
  ...extra,
});
const localEnv = { ...env, FEATURES_ON: 'guestLinks' };
async function trip() {
  const uid = op(), groupId = op();
  await createGroup(localEnv, uid, { operationId: op(), groupId, name: 'Review trip', groupCurrencyCode: 'INR',
    accountingTimeZone: 'UTC', accountingStartDate: '2026-10-01', creatorParticipantId: 'a',
    participants: [{ participantId: 'a', displayName: 'Alice' }, { participantId: 'b', displayName: 'Bob' }] }, now);
  return { uid, groupId };
}

async function receiptUpload() {
  const device = await register(env, '192.0.2.31', Date.now());
  const groupId = op();
  await createGroup(env, device.uid, { operationId: op(), groupId, name: 'Locked receipt', groupCurrencyCode: 'INR',
    accountingTimeZone: 'UTC', accountingStartDate: '2026-10-01', creatorParticipantId: 'a',
    participants: [{ participantId: 'a', displayName: 'Alice' }] }, now);
  const bytes = Uint8Array.of(255, 216, 255, 224, 1, 2, 3);
  const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
  await createExpense(env, device.uid, { groupId, operationId: op(), expense: ledger('e', { receiptId: 'photo' }) }, now);
  const issue = await issueReceiptUpload(env, device.uid, { groupId, expenseId: 'e', receiptId: 'photo', sha256, byteSize: bytes.length }, Date.now(), '', 'https://api.test');
  if (issue.status !== 'UPLOAD') throw new Error('Expected an upload capability');
  return { device, groupId, issue, bytes };
}

const lock = (uid: string) =>
  env.DB.prepare("INSERT INTO account_locks (uid, locked_at, locked_by, reason_code) VALUES (?, ?, 'review-admin', 'OTHER')").bind(uid, Date.now()).run();

it('rejects a receipt capability issued before an account lock', async () => {
  const { device, groupId, issue, bytes } = await receiptUpload();
  await lock(device.uid);
  const me = await SELF.fetch('https://api.test/v1/me', { headers: { Authorization: 'Bearer ' + device.accessToken } });
  expect(me.status).toBe(403);
  const put = await SELF.fetch(issue.target.url, { method: 'PUT', body: bytes, headers: { 'Content-Type': 'image/jpeg' } });
  expect(put.status).toBe(403);
  expect(await env.DB.prepare('SELECT status FROM receipts WHERE group_id = ?').bind(groupId).first('status')).toBe('PENDING');
});

it.each(['lock', 'revoke'] as const)('discards staged bytes when a %s wins before receipt commit', async (action) => {
  const { device, groupId, issue, bytes } = await receiptUpload();
  const raced = raceBeforeWrite(env, () => action === 'lock'
    ? lock(device.uid)
    : env.DB.prepare('UPDATE access SET revoked_at = ?, revision = revision + 1 WHERE group_id = ? AND uid = ?')
        .bind(now, groupId, device.uid).run());
  const request = new Request(issue.target.url, {
    method: 'PUT', body: bytes, headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(bytes.length) },
  });
  await expect(uploadReceipt(raced, request, issue.target.url.split('/').at(-1)!, Date.now()))
    .rejects.toMatchObject({ code: action === 'lock' ? 'ACCESS_DENIED' : 'ACCESS_REVOKED' });
  expect(await env.DB.prepare('SELECT status FROM receipts WHERE group_id = ?').bind(groupId).first('status')).toBe('PENDING');
  expect((await env.RECEIPTS.list({ prefix: `receipts/${groupId}/` })).objects).toHaveLength(0);
});

async function linkedTrip() {
  const { uid, groupId } = await trip();
  const bob = op();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO access (group_id, uid, role, linked_participant_id, joined_at, revision, updated_at, updated_by) VALUES (?, ?, 'editor', 'b', ?, 1, ?, ?)").bind(groupId, bob, now, now, uid),
    env.DB.prepare("UPDATE participants SET claimed_by_uid = ? WHERE group_id = ? AND participant_id = 'b'").bind(bob, groupId),
  ]);
  return { uid, groupId, bob };
}

it('binds concurrent payment retries to a single approval', async () => {
  const { uid, groupId, bob } = await linkedTrip();
  const input = { groupId, operationId: op(), expense: {
    expenseId: 'payment', ...repaymentFields({ from: 'a', to: 'b', amountMinor: 100, currencyCode: 'INR', date: '2026-10-02', note: 'Payment', now }),
  } };
  const pending = () => createExpense(env, uid, input, now).catch(error => error);
  let retryError: Awaited<ReturnType<typeof pending>>;
  const first = await createExpense(raceBeforeWrite(env, async () => { retryError = await pending(); }), uid, input, now).catch(error => error);
  expect(first).toMatchObject({ code: 'APPROVAL_REQUIRED', extra: { requestId: expect.any(String) } });
  expect(retryError).toMatchObject({ code: 'APPROVAL_REQUIRED', extra: first.extra });
  expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM change_requests WHERE group_id = ? AND status = 'pending'").bind(groupId).first('n')).toBe(1);
  await expect(createExpense(env, uid, { ...input, expense: { ...input.expense, description: 'Edited payment' } }, now))
    .rejects.toMatchObject({ code: 'OPERATION_REUSED' });
  await expect(createExpense(env, uid, { ...input, operationId: op() }, now))
    .rejects.toMatchObject({ code: 'PENDING_REQUESTS' });
  const requestId = first.extra.requestId;
  const vote = await respondToRequest(env, bob, { requestId, operationId: op(), approve: true }, now);
  expect(vote.status).toBe('approved');
  await expect(pending()).resolves.toMatchObject({ code: 'APPROVAL_REQUIRED', extra: { requestId } });
  expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM expenses WHERE group_id = ?').bind(groupId).first('n')).toBe(1);
});

it.each(['expense', 'participant'] as const)('serializes competing explicit %s approvals for one subject', async (kind) => {
  const { uid, groupId } = await linkedTrip();
  await createExpense(env, uid, { groupId, operationId: op(), expense: ledger('e1') }, now);
  // Move Bob's effective date so both members are affected by the change.
  const file = (e: typeof env, operationId: string) => kind === 'expense'
    ? requestExpenseChange(e, uid, { groupId, operationId, expenseId: 'e1', expectedRevision: 1, kind: 'delete' }, now)
    : requestParticipantChange(e, uid, { groupId, operationId, kind: 'update',
        participant: { participantId: 'b', expectedRevision: 1, effectiveFromDate: '2026-11-01' } }, now);
  const winnerOperation = op();
  const won = async () => { expect((await file(env, winnerOperation)).status).toBe('pending'); };
  await expect(file(raceBeforeWrite(env, won), op())).rejects.toMatchObject({ code: 'PENDING_REQUESTS' });
  const winner = await file(env, winnerOperation);
  expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM change_requests WHERE group_id = ? AND status = 'pending'").bind(groupId).first('n')).toBe(1);
  expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM audit WHERE subject_id = ? AND type = 'REQUEST_CREATED'").bind(winner.requestId).first('n')).toBe(1);
});

it('keeps a live guest link revocable after 50 newer revoked links', async () => {
  const { uid, groupId } = await trip();
  const input = { groupId };
  const live = await createGuestLink(localEnv, uid, input, now);
  for (let i = 1; i <= 50; i++) {
    const time = now + Math.floor((i - 1) / 19) * 86_400_000 + i;
    const newer = await createGuestLink(localEnv, uid, input, time);
    await revokeGuestLink(localEnv, uid, { groupId, linkId: newer.linkId }, time);
  }
  const later = now + 3 * 86_400_000;
  const listed = await listGuestLinks(localEnv, uid, input, later);
  expect(listed).toHaveLength(51);
  expect(listed[0]).toMatchObject({ linkId: live.linkId });
  expect((await guestPage(localEnv, live.token, later, '192.0.2.33')).status).toBe(200);
  await revokeGuestLink(localEnv, uid, { groupId, linkId: live.linkId }, later);
  expect((await guestPage(localEnv, live.token, later, '192.0.2.33')).status).toBe(404);
});

it('returns usable invites ahead of expired, exhausted and revoked invite history', async () => {
  const { uid, groupId } = await trip();
  const live = await createInvite(env, uid, { groupId, role: 'editor' }, now);
  const later = now + 1000;
  const history = Array.from({ length: 101 }, (_, i) => env.DB.prepare(`INSERT INTO invites
    (invite_id, group_id, token_hash, role, created_by, created_at, expires_at, max_uses, uses, revoked_at)
    VALUES (?1, ?2, ?1, 'editor', ?3, ?4, ?5, 1, ?6, ?7)`)
    .bind(op(), groupId, uid, now + i + 1, i % 3 === 0 ? later : later + 1000, i % 3 === 1 ? 1 : 0, i % 3 === 2 ? now + i + 1 : null));
  await env.DB.batch(history.slice(0, 50));
  await env.DB.batch(history.slice(50));
  const listed = await listInvites(env, uid, { groupId }, later);
  expect(listed).toHaveLength(101);
  expect(listed[0]).toMatchObject({ inviteId: live.inviteId });
  await revokeInvite(env, uid, { groupId, inviteId: live.inviteId }, later);
  expect(await listInvites(env, uid, { groupId }, later)).toHaveLength(100);
});

it.each(['native', 'email'] as const)('blocks an in-flight preferences write after %s account deletion', async (kind) => {
  const uid = kind === 'native' ? (await register(env, '192.0.2.34', now)).uid : op();
  if (kind === 'email') {
    await env.DB.prepare("INSERT INTO web_identities (identity_id, provider, provider_subject, uid, created_at, last_login_at) VALUES (?, 'email', ?, ?, ?, ?)")
      .bind(op(), op(), uid, now, now).run();
  }
  await expect(setNotificationPrefs(env, uid, { prefs: { payments: false } }, now)).resolves.toMatchObject({ prefs: { payments: false } });
  const raced = raceBeforeWrite(env, () => deleteAccount(env, uid, { confirm: true }, now + 1));
  await expect(setNotificationPrefs(raced, uid, { prefs: { payments: false } }, now))
    .rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
  expect(await env.DB.prepare('SELECT uid FROM devices WHERE uid = ?').bind(uid).first()).toBeNull();
  expect(await env.DB.prepare('SELECT payments FROM notification_prefs WHERE uid = ?').bind(uid).first('payments')).toBeNull();
});

it('keeps the first approval when the same voter concurrently rejects', async () => {
  const { uid, groupId } = await trip();
  const bob = op(), requestId = op();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO access (group_id, uid, role, joined_at, revision, updated_at, updated_by) VALUES (?, ?, 'editor', ?, 1, ?, ?)").bind(groupId, bob, now, now, uid),
    env.DB.prepare("INSERT INTO change_requests (request_id, group_id, kind, requested_by, status, expires_at, payload_json, created_at) VALUES (?, ?, 'EXPENSE_CREATE', ?, 'pending', ?, '{}', ?)").bind(requestId, groupId, uid, now + 60000, now),
    env.DB.prepare("INSERT INTO change_request_votes (request_id, uid, vote) VALUES (?, ?, NULL), (?, ?, NULL)").bind(requestId, bob, requestId, op()),
  ]);
  const approve = () => respondToRequest(env, bob, { requestId, operationId: op(), approve: true }, now);
  await respondToRequest(raceBeforeWrite(env, approve), bob, { requestId, operationId: op(), approve: false }, now);
  expect(await env.DB.prepare('SELECT vote FROM change_request_votes WHERE request_id = ? AND uid = ?').bind(requestId, bob).first('vote')).toBe('approve');
  expect(await env.DB.prepare('SELECT status FROM change_requests WHERE request_id = ?').bind(requestId).first('status')).toBe('pending');
  expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM audit WHERE subject_id = ? AND type = 'REQUEST_REJECTED'").bind(requestId).first('n')).toBe(0);
});
