/**
 * @jest-environment node
 */
// End to end through the Functions emulator: two anonymous Auth-emulator
// users act as two phones, calling the built callables (functions/lib) over
// the callable HTTP protocol and reading back through Security Rules.
import { createHash, randomUUID } from 'node:crypto';

const PROJECT = 'demo-trekcents';
const FN = `http://127.0.0.1:5001/${PROJECT}/asia-south1`;

interface User {
  uid: string;
  idToken: string;
}

async function anonymousUser(): Promise<User> {
  const res = await fetch(
    `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }) },
  );
  const body = (await res.json()) as { localId: string; idToken: string };
  return { uid: body.localId, idToken: body.idToken };
}

async function call<T = Record<string, unknown>>(name: string, user: User | null, data: unknown) {
  const res = await fetch(`${FN}/${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(user && { authorization: `Bearer ${user.idToken}` }) },
    body: JSON.stringify({ data }),
  });
  const body = (await res.json()) as { result?: T; error?: { details?: { code: string } } };
  if (body.error) return { ok: false as const, code: body.error.details?.code };
  return { ok: true as const, value: body.result as T };
}

// Firestore REST as the signed-in user, so rules apply.
async function readAs(user: User, path: string) {
  const res = await fetch(
    `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`,
    { headers: { authorization: `Bearer ${user.idToken}` } },
  );
  return { status: res.status, body: (await res.json()) as { documents?: { fields: Record<string, { stringValue?: string }> }[] } };
}

beforeAll(() => {
  if (!process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error('Run via npm run test:emulator');
});

test('two phones: create, invite, join, add a late joiner, both read it', async () => {
  const [alice, bob, stranger] = await Promise.all([anonymousUser(), anonymousUser(), anonymousUser()]);
  const groupId = randomUUID();

  const created = await call('v2CreateGroup', alice, {
    operationId: randomUUID(),
    groupId,
    name: 'Goa Weekend',
    groupCurrencyCode: 'INR',
    accountingTimeZone: 'Asia/Kolkata',
    accountingStartDate: '2026-11-01',
    participants: [
      { participantId: 'pA', displayName: 'Asha' },
      { participantId: 'pB', displayName: 'Bala' },
    ],
    creatorParticipantId: 'pA',
  });
  expect(created).toMatchObject({ ok: true, value: { revision: 1, doc: { name: 'Goa Weekend', createdByUid: alice.uid } } });

  expect((await readAs(bob, `v2groups/${groupId}`)).status).toBe(403);
  const invite = await call<{ token: string }>('v2CreateInvite', alice, { groupId });
  expect(invite.ok).toBe(true);
  const token = invite.ok ? invite.value.token : '';

  expect(await call('v2RedeemInvite', bob, { token })).toEqual({
    ok: true,
    value: { groupId, role: 'editor', alreadyMember: false },
  });
  const added = await call('v2AddParticipant', bob, {
    operationId: randomUUID(),
    groupId,
    participantId: 'pD',
    displayName: 'Dev',
    joiningPolicy: 'PROSPECTIVE',
    effectiveFromDate: '2026-11-04',
  });
  expect(added).toMatchObject({ ok: true, value: { revision: 1, doc: { addedByUid: bob.uid } } });

  for (const user of [alice, bob]) {
    const { status, body } = await readAs(user, `v2groups/${groupId}/participants`);
    expect(status).toBe(200);
    const dates = Object.fromEntries(
      body.documents!.map((d) => [d.fields.participantId.stringValue, d.fields.effectiveFromDate.stringValue]),
    );
    expect(dates).toEqual({ pA: '2026-11-01', pB: '2026-11-01', pD: '2026-11-04' });
  }
  expect((await readAs(stranger, `v2groups/${groupId}/participants`)).status).toBe(403);
});

test('typed error codes cross the wire (spec 7.2)', async () => {
  const user = await anonymousUser();
  expect(await call('v2RedeemInvite', null, { token: 'A'.repeat(22) })).toEqual({ ok: false, code: 'AUTH_REQUIRED' });
  expect(await call('v2RedeemInvite', user, { token: 'A'.repeat(22) })).toEqual({ ok: false, code: 'INVITE_INVALID' });
  expect(await call('v2AddParticipant', user, { groupId: 'nope' })).toEqual({ ok: false, code: 'INVALID_ARGUMENT' });
  expect(await call('v2CreateInvite', user, { groupId: 'guessed-group' })).toEqual({ ok: false, code: 'ACCESS_DENIED' });
});

test('expense callables: create replays, a stale update returns the server version', async () => {
  const alice = await anonymousUser();
  const groupId = randomUUID();
  await call('v2CreateGroup', alice, {
    operationId: randomUUID(),
    groupId,
    name: 'Goa',
    groupCurrencyCode: 'INR',
    accountingTimeZone: 'Asia/Kolkata',
    accountingStartDate: '2026-11-01',
    participants: [{ participantId: 'pA', displayName: 'Asha' }],
  });
  const expense = {
    expenseId: 'e1', description: 'Dinner', expenseDate: '2026-11-02', payerParticipantId: 'pA',
    splitMode: 'AUTO_ELIGIBLE', originalCurrencyCode: 'INR', originalAmountMinor: 50000, originalCurrencyExponent: 2,
    rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 0, convertedGroupAmountMinor: 50000,
    categoryId: 'food', categorySource: 'AUTO',
  };
  const create = { operationId: randomUUID(), groupId, expense };
  const first = await call('v2CreateExpense', alice, create);
  expect(first).toMatchObject({ ok: true, value: { revision: 1, doc: { deletedAt: null, createdByUid: alice.uid } } });
  expect(await call('v2CreateExpense', alice, create)).toEqual(first);

  const update = (expectedRevision: number) => ({ operationId: randomUUID(), groupId, expectedRevision, expense });
  expect(await call('v2UpdateExpense', alice, update(1))).toMatchObject({ ok: true, value: { revision: 2 } });
  expect(await call('v2UpdateExpense', alice, update(1))).toEqual({ ok: false, code: 'CONFLICT' });
  expect(await call('v2DeleteExpense', alice, { operationId: randomUUID(), groupId, expenseId: 'e1', expectedRevision: 1 })).toMatchObject({
    ok: true,
    value: { revision: 3 },
  });
});

// T08 proof of concept over the phone's protocol: callable → upload to the
// returned target → the Storage finalize trigger (deployed in the Functions
// emulator) verifies → a member on another "phone" reads the bytes back.
test('receipt: issue, upload, finalize trigger marks READY, the other phone reads it (AT-026)', async () => {
  const [alice, bob, stranger] = await Promise.all([anonymousUser(), anonymousUser(), anonymousUser()]);
  const groupId = randomUUID();
  await call('v2CreateGroup', alice, {
    operationId: randomUUID(),
    groupId,
    name: 'Goa',
    groupCurrencyCode: 'INR',
    accountingTimeZone: 'Asia/Kolkata',
    accountingStartDate: '2026-11-01',
    participants: [{ participantId: 'pA', displayName: 'Asha' }],
  });
  const invite = await call<{ token: string }>('v2CreateInvite', alice, { groupId });
  await call('v2RedeemInvite', bob, { token: invite.ok && invite.value.token });

  const bytes = Buffer.alloc(4096, 7);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const receiptId = randomUUID();
  const expense = {
    expenseId: 'e1', description: 'Dinner', expenseDate: '2026-11-02', payerParticipantId: 'pA',
    splitMode: 'AUTO_ELIGIBLE', originalCurrencyCode: 'INR', originalAmountMinor: 50000, originalCurrencyExponent: 2,
    rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 0, convertedGroupAmountMinor: 50000,
    categoryId: 'food', categorySource: 'AUTO', receiptId,
  };
  expect(await call('v2CreateExpense', alice, { operationId: randomUUID(), groupId, expense })).toMatchObject({ ok: true });

  const req = { groupId, expenseId: 'e1', receiptId, sha256, byteSize: bytes.length };
  expect(await call('v2IssueReceiptUpload', null, req)).toEqual({ ok: false, code: 'AUTH_REQUIRED' });
  expect(await call('v2IssueReceiptUpload', stranger, req)).toEqual({ ok: false, code: 'ACCESS_DENIED' });
  const issued = await call<{ status: string; target: { url: string; method: string; headers: Record<string, string> } }>(
    'v2IssueReceiptUpload', alice, req,
  );
  if (!issued.ok) throw new Error(`issue failed: ${issued.code}`);
  const { target } = issued.value;
  expect(target.url).toContain(encodeURIComponent(`receipts/${groupId}/${receiptId}.jpg`));
  const put = await fetch(target.url, { method: target.method, headers: target.headers, body: new Uint8Array(bytes) });
  expect(put.status).toBe(200);

  let status: string | undefined;
  for (let i = 0; i < 60 && status !== 'READY'; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const doc = await readAs(bob, `v2groups/${groupId}/receipts/${receiptId}`);
    status = doc.status === 200 ? (doc.body as unknown as { fields: { status: { stringValue: string } } }).fields.status.stringValue : undefined;
  }
  expect(status).toBe('READY');

  const read = await call<{ url: string; headers: Record<string, string> }>('v2GetReceiptUrl', bob, { groupId, receiptId });
  if (!read.ok) throw new Error(`read failed: ${read.code}`);
  const got = Buffer.from(await (await fetch(read.value.url, { headers: read.value.headers })).arrayBuffer());
  expect(createHash('sha256').update(got).digest('hex')).toBe(sha256);
  expect(await call('v2GetReceiptUrl', stranger, { groupId, receiptId })).toEqual({ ok: false, code: 'ACCESS_DENIED' });
});

test('category callables: create, remember, rename, clear and archive cross the phone protocol', async () => {
  const [alice, stranger] = await Promise.all([anonymousUser(), anonymousUser()]);
  const groupId = randomUUID();
  await call('v2CreateGroup', alice, { operationId: randomUUID(), groupId, name: 'Categories', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-10-01', participants: [{ participantId: 'a', displayName: 'A' }] });
  const created = { operationId: randomUUID(), groupId, categoryId: 'passport', label: 'Passport photos' };
  expect(await call('v2CreateCategory', stranger, created)).toEqual({ ok: false, code: 'ACCESS_DENIED' });
  expect(await call('v2CreateCategory', alice, created)).toMatchObject({ ok: true, value: { revision: 1 } });
  expect((await readAs(alice, `v2groups/${groupId}/categories`)).status).toBe(200);
  expect((await readAs(stranger, `v2groups/${groupId}/categories`)).status).toBe(403);
  const overrideId = createHash('sha256').update('passport photos').digest('hex');
  const override = { operationId: randomUUID(), groupId, overrideId, phrase: 'Passport photos', categoryId: 'passport', expectedRevision: 0 };
  expect(await call('v2SetCategoryOverride', alice, override)).toMatchObject({ ok: true, value: { revision: 1 } });
  expect(await call('v2UpdateCategory', alice, { operationId: randomUUID(), groupId, categoryId: 'passport', expectedRevision: 1, label: 'Visa photos' })).toMatchObject({ ok: true, value: { revision: 2 } });
  expect(await call('v2SetCategoryOverride', alice, { operationId: randomUUID(), groupId, overrideId, phrase: 'Passport photos', expectedRevision: 1, clear: true })).toMatchObject({ ok: true, value: { revision: 2, doc: { cleared: true } } });
  expect(await call('v2UpdateCategory', alice, { operationId: randomUUID(), groupId, categoryId: 'passport', expectedRevision: 2, archive: true })).toMatchObject({ ok: true, value: { revision: 3 } });
});
