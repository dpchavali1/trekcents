// Pure helpers behind Home and Group: join input parsing, the dashboard
// rows, the New-group form rules and its retry-safe request.
import { createGroupActions, createGroupRequest, newCreateGroupDraft } from '../../src/data/groupActions';
import { createGroupStore } from '../../src/data/groups';
import { createRepo } from '../../src/data/repo';
import type { SessionDeps } from '../../src/data/session';
import type { ParticipantDoc } from '../../src/domain/schema';
import { summarize } from '../../src/domain/settle';
import { inviteLink, parseJoinInput } from '../../src/domain/joinInput';
import { buildDashboard } from '../../src/features/dashboard/dashboardModel';
import { validateGroupForm } from '../../src/features/groups/validateGroupForm';
import { openTestDb, testDeps } from '../data/harness';

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';

test('invite links are https through the server when it has an https address', () => {
  expect(inviteLink(TOKEN, 'https://api.example')).toBe(`https://api.example/join/${TOKEN}`);
  expect(inviteLink(TOKEN, 'http://127.0.0.1:8787')).toBe(`monisplit://join/${TOKEN}`);
  expect(inviteLink(TOKEN, null)).toBe(`monisplit://join/${TOKEN}`);
});

describe('join input', () => {
  test.each([
    [inviteLink(TOKEN), { kind: 'invite', token: TOKEN }],
    [`Join "Goa" on MoniSplit: ${inviteLink(TOKEN)} see you!`, { kind: 'invite', token: TOKEN }],
    [`https://trekcents.app/join/${TOKEN}`, { kind: 'invite', token: TOKEN }],
    [`Join "Goa": ${inviteLink(TOKEN, 'https://api.example')}`, { kind: 'invite', token: TOKEN }],
    [` ${TOKEN} `, { kind: 'invite', token: TOKEN }],
    ['abcd-1234', { kind: 'legacy', code: 'ABCD1234' }],
    ['ABCD 1234', { kind: 'legacy', code: 'ABCD1234' }],
    ['', { kind: 'invalid' }],
    ['ABC-123', { kind: 'invalid' }],
    [`monisplit://join/${TOKEN}x`, { kind: 'invalid' }],
  ])('%j', (text, expected) => {
    expect(parseJoinInput(text)).toEqual(expected);
  });
});

const p = (participantId: string, displayName: string, from = '2026-10-01', isActive = true): ParticipantDoc => ({
  participantId, displayName, effectiveFromDate: from, joiningPolicy: 'PROSPECTIVE', isActive,
  addedAt: 0, addedByUid: 'u', revision: 1, updatedAt: 0, updatedByUid: 'u',
});

test('dashboard rows: names, who pays whom, bars and late joiners', () => {
  const people = [p('b', 'Balu'), p('a', 'Asha'), p('c', 'Chitra', '2026-10-03')];
  const e = (expenseId: string, payer: string, amount: number, date: string, categoryId: string) => ({
    expenseId, payerParticipantId: payer, convertedGroupAmountMinor: amount, expenseDate: date, categoryId, splitMode: 'AUTO_ELIGIBLE' as const,
  });
  const summary = summarize([e('1', 'a', 600, '2026-10-01', 'food'), e('2', 'b', 900, '2026-10-03', 'stay')], people, '2026-10-01');
  const d = buildDashboard(summary, people, '2026-10-01');
  expect(d.totalMinor).toBe(1500);
  expect(d.peopleCount).toBe(3);
  expect(d.people.map((r) => [r.name, r.paidMinor, r.shareMinor, r.balanceMinor])).toEqual([
    ['Asha', 600, 600, 0],
    ['Balu', 900, 600, 300],
    ['Chitra', 0, 300, -300],
  ]);
  expect(d.transfers).toEqual([{ fromId: 'c', toId: 'b', from: 'Chitra', to: 'Balu', amountMinor: 300 }]);
  expect(d.byCategory.map((b) => [b.label, b.minor, b.fraction])).toEqual([
    ['Stay & accommodation', 900, 1],
    ['Food & drinks', 600, 600 / 900],
  ]);
  expect(d.byDay.map((b) => b.key)).toEqual(['2026-10-01', '2026-10-03']);
  expect(d.lateJoiners).toEqual([{ participantId: 'c', name: 'Chitra', from: '2026-10-03' }]);
});

test('an empty group has no transfers or bars', () => {
  const people = [p('a', 'Asha')];
  const d = buildDashboard(summarize([], people, '2026-10-01'), people, '2026-10-01');
  expect([d.totalMinor, d.transfers, d.byCategory, d.byDay]).toEqual([0, [], [], []]);
});

describe('New group form', () => {
  test.each([
    ['', ['Asha'], { name: 'Give the group a name, like “Goa trip”.' }],
    ['Goa', ['', ' '], { people: 'Add at least one person who shares costs.' }],
    ['Goa', ['Asha', 'asha '], { people: 'Two people have the same name. Add an initial to tell them apart.' }],
    ['Goa', ['Asha', ''], {}],
  ])('%j %j', (name, names, expected) => {
    expect(validateGroupForm(name, names)).toEqual(expected);
  });

  test('the request keeps slot ids, today in the group time zone and the creator', () => {
    let n = 0;
    const draft = newCreateGroupDraft({ uuid: () => `id${n++}` }, 3);
    const req = createGroupRequest(
      { ...draft, participantIds: [draft.participantIds[0], draft.participantIds[2]] },
      { name: 'Goa', currencyCode: 'INR', names: ['Asha', 'Chitra'], meIndex: 1, timeZone: 'Asia/Kolkata' },
      new Date('2026-10-08T20:00:00Z'), // already 9 Oct in India
    );
    expect(req).toEqual({
      operationId: 'id0', groupId: 'id1', name: 'Goa', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata',
      accountingStartDate: '2026-10-09',
      participants: [{ participantId: 'id2', displayName: 'Asha' }, { participantId: 'id4', displayName: 'Chitra' }],
      creatorParticipantId: 'id4',
    });
  });

  test('create shows the group only after the server answers; a retry resends the same request', async () => {
    const db = await openTestDb();
    const deps = testDeps();
    const repo = createRepo(db, deps);
    const groups = createGroupStore(db, repo, deps);
    const session: SessionDeps = { currentUid: async () => 'u1', signInAnonymously: async () => 'u1' };
    const sent: unknown[] = [];
    let mode: 'offline' | 'up' = 'offline';
    const call = async (name: string, data: unknown) => {
      sent.push([name, data]);
      if (mode === 'offline') throw Object.assign(new Error('offline'), { code: 'functions/unavailable' });
      const r = data as { groupId: string; name: string; accountingStartDate: string };
      return { revision: 1, doc: { schemaVersion: 2, name: r.name, groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'Asia/Kolkata', accountingStartDate: r.accountingStartDate, createdAt: 0, createdByUid: 'u1', revision: 1, updatedAt: 0, updatedByUid: 'u1' } };
    };
    const actions = createGroupActions({ session, call, repo, groups, now: deps.now, uuid: deps.uuid });
    const req = createGroupRequest(newCreateGroupDraft(deps, 1), { name: 'Goa', currencyCode: 'INR', names: ['Asha'], timeZone: 'Asia/Kolkata' }, new Date());

    expect(await actions.createGroup(req)).toEqual({ ok: false, code: 'OFFLINE' });
    expect(await groups.homeCards('u1')).toEqual([]);

    mode = 'up';
    expect(await actions.createGroup(req)).toEqual({ ok: true, value: { uid: 'u1', groupId: req.groupId } });
    expect(sent[0]).toEqual(sent[1]);
    const [card] = await groups.homeCards('u1');
    expect(card).toMatchObject({ name: 'Goa', role: 'owner', peopleCount: 1 });
  });
});

test('11. a bill photo is loaded with this phone’s own session, never a bearer link', async () => {
  const db = await openTestDb();
  const deps = testDeps();
  const repo = createRepo(db, deps);
  const groups = createGroupStore(db, repo, deps);
  const session: SessionDeps = { currentUid: async () => 'u1', signInAnonymously: async () => 'u1' };
  const call = async () => ({ url: 'https://api.test/v1/groups/g1/receipts/r1', headers: {} });
  const authHeaders = async () => ({ Authorization: 'Bearer mine' });
  // Android's <Image> drops source.headers (found on staging: the GET arrived with no Authorization and got 401),
  // so the app fetches the bytes itself and hands the image a data: URI.
  const fetchBytes = jest.fn(async (_url: string, _init?: RequestInit) => new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), { status: 200, headers: { 'Content-Type': 'image/jpeg' } }));
  const actions = createGroupActions({ session, call, authHeaders, fetch: fetchBytes as unknown as typeof fetch, repo, groups, now: deps.now, uuid: deps.uuid });
  expect(await actions.receiptUrl('g1', 'r1')).toEqual({ ok: true, value: { url: 'data:image/jpeg;base64,/9j/2Q==' } });
  expect(fetchBytes).toHaveBeenCalledWith('https://api.test/v1/groups/g1/receipts/r1', { headers: { Authorization: 'Bearer mine' } });
  const refused = createGroupActions({ session, call, authHeaders, fetch: (async () => new Response('', { status: 403 })) as unknown as typeof fetch, repo, groups, now: deps.now, uuid: deps.uuid });
  expect(await refused.receiptUrl('g1', 'r1')).toEqual({ ok: false, code: 'ACCESS_DENIED' });
  const gone = createGroupActions({ session, call, authHeaders, fetch: (async () => new Response('', { status: 404 })) as unknown as typeof fetch, repo, groups, now: deps.now, uuid: deps.uuid });
  expect(await gone.receiptUrl('g1', 'r1')).toEqual({ ok: false, code: 'RECEIPT_UNAVAILABLE' });
  const offline = createGroupActions({ session, call, authHeaders, fetch: (async () => { throw new TypeError('Network request failed'); }) as unknown as typeof fetch, repo, groups, now: deps.now, uuid: deps.uuid });
  expect(await offline.receiptUrl('g1', 'r1')).toEqual({ ok: false, code: 'OFFLINE' });
  const noAuth = createGroupActions({ session, call, repo, groups, now: deps.now, uuid: deps.uuid });
  expect(await noAuth.receiptUrl('g1', 'r1')).toEqual({ ok: false, code: 'NOT_CONFIGURED' });
});

test('reminderMessage names the debtor, the creditor, the amount and the group, and sends nothing itself', () => {
  const { reminderMessage } = require('../../src/features/dashboard/dashboardModel');
  const row = { fromId: 'b', toId: 'a', from: 'Balu', to: 'Asha', amountMinor: 500 };
  expect(reminderMessage(row, '₹5.00', 'Goa trip')).toBe("Hi Balu, MoniSplit shows you owe Asha ₹5.00 for “Goa trip”. Once it's paid, it can be marked as paid in the app.");
});
test('reminderPayLines puts the UPI ID in plain text next to the upi:// link, and only methods for the currency', () => {
  const { reminderPayLines, reminderMessage } = require('../../src/features/dashboard/dashboardModel');
  const handles = { venmo: 'samlee1', paypal: 'samlee', upi: 'asha@okaxis' };
  const row = { from: 'Balu', to: 'Asha', amountMinor: 235000 };
  expect(reminderPayLines(handles, row, 'INR', 'Goa trip')).toEqual([
    'UPI ID: asha@okaxis',
    'Pay via UPI: upi://pay?pa=asha%40okaxis&pn=Asha&am=2350.00&cu=INR&tn=Goa%20trip',
  ]);
  expect(reminderPayLines(handles, row, 'USD', 'Trip')).toEqual([
    'Pay via Venmo: https://venmo.com/samlee1?txn=pay&amount=2350.00&note=Trip',
    'Pay via PayPal: https://www.paypal.me/samlee/2350.00USD',
  ]);
  expect(reminderPayLines({}, row, 'INR', 'Goa trip')).toEqual([]);
  const m = reminderMessage(row, '₹2,350', 'Goa trip', reminderPayLines(handles, row, 'INR', 'Goa trip'));
  expect(m.split('\n').slice(1)).toEqual(['UPI ID: asha@okaxis', expect.stringMatching(/^Pay via UPI: upi:\/\/pay\?/)]);
});
test('reminderMessage tones all carry the names, amount and group, and the pay lines', () => {
  const { reminderMessage } = require('../../src/features/dashboard/dashboardModel');
  const row = { from: 'Balu', to: 'Asha', amountMinor: 500 };
  for (const tone of ['friendly', 'tripOver', 'gentle']) {
    const m = reminderMessage(row, '₹5.00', 'Goa trip', ['Pay via UPI: x'], tone);
    expect(m).toContain('Balu'); expect(m).toContain('Asha'); expect(m).toContain('₹5.00'); expect(m).toContain('Goa trip');
    expect(m.endsWith('\nPay via UPI: x')).toBe(true);
  }
  expect(reminderMessage(row, '₹5.00', 'Goa trip', [], 'tripOver')).not.toEqual(reminderMessage(row, '₹5.00', 'Goa trip'));
});

