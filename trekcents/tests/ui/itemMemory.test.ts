// Reopening an itemized expense: remembered rows come back only if they still reproduce the saved EXACT split.
import { buildSamplePlan, personId } from '../../src/domain/seedScenarios';
import { emptyEntry, entryFromExpense } from '../../src/features/expenses/entryForm';
import { computeDraft, draftFromSample, emptyItemDraft, type ItemDraft } from '../../src/features/expenses/itemizeForm';
import { forgetItems, recallItems, rememberItems, type ItemStore } from '../../src/features/expenses/itemMemory';

const mem = (): ItemStore & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v), remove: async (k) => void m.delete(k) };
};
const people = ['ravi', 'siva'];
const draft: ItemDraft = {
  ...emptyItemDraft(),
  items: [{ key: 'a', name: 'Pizza', amountText: '60', ids: ['ravi'] }, { key: 'b', name: 'Beer', amountText: '40.01', ids: null }],
  extras: { ...emptyItemDraft().extras, TAX: { amountText: '5', equal: true }, TIP: { amountText: '10', equal: false, custom: true, customTexts: { ravi: '4', siva: '6' } } },
};
const saved = () => {
  const r = computeDraft(draft, people, 'USD');
  if (!r.ok) throw new Error('draft');
  return { ...emptyEntry('2026-01-05' as never, 'ravi'), ...r.patch };
};

test('the remembered rows, assignments and modes reopen when they match the saved split', async () => {
  const s = mem();
  await rememberItems(s, 'e1', draft);
  const r = await recallItems(s, 'e1', saved(), people, 'USD');
  expect(r.mismatch).toBe(false);
  expect(r.state.itemDraft?.items.map((i) => [i.name, i.amountText, i.ids])).toEqual([['Pizza', '60', ['ravi']], ['Beer', '40.01', null]]);
  expect(r.state.itemDraft?.extras.TAX.equal).toBe(true);
  expect(r.state.itemDraft?.extras.TIP).toMatchObject({ custom: true, customTexts: { ravi: '4', siva: '6' } });
});

test('if the split was changed elsewhere, the saved split wins and the mismatch is reported', async () => {
  const s = mem();
  await rememberItems(s, 'e1', draft);
  const st = saved();
  const r = await recallItems(s, 'e1', { ...st, shareTexts: { ...st.shareTexts, ravi: '1.00' } }, people, 'USD');
  expect(r.state.itemDraft).toBeUndefined();
  expect(r.mismatch).toBe(true);
  const amount = await recallItems(s, 'e1', { ...st, amountText: '1.00' }, people, 'USD');
  expect(amount.mismatch).toBe(true);
  const notExact = await recallItems(s, 'e1', { ...st, shareMode: 'PERCENT' }, people, 'USD');
  expect(notExact.mismatch).toBe(true);
});

test('nothing remembered, corrupt data, forgetting, and a failing store all fall back to the plain split', async () => {
  const s = mem();
  expect(await recallItems(s, 'none', saved(), people, 'USD')).toMatchObject({ mismatch: false });
  s.m.set('monisplit.items.v1.bad', '{not json');
  expect((await recallItems(s, 'bad', saved(), people, 'USD')).state.itemDraft).toBeUndefined();
  await rememberItems(s, 'e1', draft);
  await forgetItems(s, 'e1');
  expect(s.m.size).toBe(1);
  const broken: ItemStore = { get: async () => { throw new Error('x'); }, set: async () => { throw new Error('x'); }, remove: async () => { throw new Error('x'); } };
  await expect(rememberItems(broken, 'e', draft)).resolves.toBeUndefined();
  expect((await recallItems(broken, 'e', saved(), people, 'USD')).mismatch).toBe(false);
});

test('the sample group’s dinner reopens item by item on the phone that made it', async () => {
  for (const cur of ['INR', 'USD', 'JPY']) {
    const plan = buildSamplePlan({ runId: 'abc123', now: Date.UTC(2026, 9, 18, 12), currency: cur, timeZone: 'Asia/Kolkata', youName: 'You', groupName: 'Sample' });
    const step = plan.steps.find((s) => s.t === 'expense' && s.items);
    if (step?.t !== 'expense' || !step.items) throw new Error('no itemized step');
    const s = mem();
    await rememberItems(s, step.fields.expenseId, draftFromSample(step.items, cur));
    const everyone = plan.people.filter((p) => !p.lateFrom).map((p) => personId(plan.runId, p.key));
    const r = await recallItems(s, step.fields.expenseId, entryFromExpense(step.fields as never), everyone, cur);
    expect(r.mismatch).toBe(false);
    expect(r.state.itemDraft?.items.map((i) => i.name)).toEqual(['Fish thali', 'Prawn curry', 'Veg biryani', 'Fresh juice x4']);
    expect(r.state.itemDraft?.extras.TIP.equal).toBe(true);
  }
});
