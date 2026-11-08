// Hardening step 4: a photo queued after its expense was saved, still being sent when the phone switches account.
// Real SQLite, real photo worker and transport, real createClient; only fetch and the file upload are faked.
import { createClient, type IdentityStore } from '../../src/data/cloud';
import { createReceiptTransport, createReceiptWorker } from '../../src/data/receipts';
import { createRepo } from '../../src/data/repo';
import { syncPass } from '../../src/data/sync';
import { expenseInput, FakeServer, localReceipt, openTestDb, seedGroup, testDeps } from './harness';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-secure-store', () => ({}));

const U1 = 'uid-1';
const slot = (value: string | null = null) => {
  const s = { value, get: async () => s.value, set: async (v: string) => void (s.value = v), clear: async () => void (s.value = null) };
  return s satisfies IdentityStore;
};
const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => ({ data }) });
const later = Date.now() + 3600_000;
const target = { url: 'https://storage.example/put', method: 'PUT' as const, headers: {}, expiresAt: later };
const fetchMock = jest.fn();
beforeEach(() => { fetchMock.mockReset(); global.fetch = fetchMock as unknown as typeof fetch; });
const flush = () => new Promise((r) => setTimeout(r, 0));

test("a photo whose upload grant answers after the switch is not uploaded, and is not marked sent", async () => {
  const db = await openTestDb();
  const deps = testDeps();
  const repo = createRepo(db, deps);
  await seedGroup(repo);
  await repo.addExpense(U1, expenseInput('e1', 500_00, { receiptId: 'r1' }), 'op1', localReceipt('r1'));
  await syncPass(db, { uid: U1, send: new FakeServer().send, now: deps.now, random: () => 0.5 }); // the expense is saved

  const c = createClient('https://api.test', slot(JSON.stringify({ uid: U1, deviceSecret: 'dsA' })), slot(JSON.stringify({ uid: 'uid-2', deviceSecret: 'dsB' })));
  fetchMock.mockResolvedValueOnce(ok({ accessToken: 'at-A', expiresAt: later }));
  let release!: (r: unknown) => void;
  fetchMock.mockImplementationOnce(() => new Promise((res) => { release = res; })); // the upload grant
  const upload = jest.fn(async () => 200);
  const worker = createReceiptWorker(db, { uid: U1, transport: createReceiptTransport(c.call, upload), now: deps.now, random: () => 0.5 }, () => {});

  const pass = worker.trigger();
  await flush();
  const issue = fetchMock.mock.calls[1];
  expect(issue[0]).toBe('https://api.test/v1/call/v2IssueReceiptUpload');
  expect(issue[1].headers['X-Expected-Account']).toBe(U1); // the server refuses it under any other account

  await c.credentials.commitStaged();
  release(ok({ status: 'UPLOAD', revision: 1, target }));
  await pass;

  expect(upload).not.toHaveBeenCalled();
  expect(await db.getAllAsync('SELECT receipt_id, state FROM receipt_local', [])).toEqual([{ receipt_id: 'r1', state: 'PENDING' }]);
});
