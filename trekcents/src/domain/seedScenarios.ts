// Pure parts of scripts/seed-test-group.ts: the scenario plan and the balances the app should show for it. No network,
// no clock (the caller passes `now`), so tests/seedScenarios.test.ts can pin it down. All money rules come from
// src/domain; nothing is recomputed here.
import {
  participationBoundary, type Expense, type Participant, type PayerContribution, type SplitMode, type SplitShare,
} from './allocate';
import { BUILT_IN_CATEGORIES } from './categories';
import { currencyExponent } from './currencies';
import { todayIn, type LocalDate } from './dates';
import { checkExpenseInGroup, parseExpenseFields, type ExpenseFields } from './expenseCommands';
import { itemizeShares } from './itemize';
import { convertMinor } from './money';
import { parseRecurringFields, type RecurringFields } from './recurringCommands';
import { repaymentFields } from './repayment';
import { suggestTransfers, summarize, type Transfer } from './settle';

// A server flag that must be on for a step to be stored (worker FEATURES_ON). Steps that need one are skipped, with the
// server's reason, when the target refuses it.
export type Feature = 'advancedSplits' | 'recurringExpenses' | 'settlementRequests';

export interface PersonSpec {
  key: string;
  name: string;
  /** Joins after the group is created, sharing automatic splits only from this date. */
  lateFrom?: LocalDate;
}

export type SampleExtraKind = 'TAX' | 'SERVICE' | 'TIP' | 'DISCOUNT';
/**
 * How an itemized step was made, for the app to remember on the creating phone (item rows are device-only; see
 * features/expenses/itemMemory.ts). `ids` are participant ids; `equal: false` splits in proportion to items.
 */
export interface SampleItems {
  items: { name: string; amountMinor: number; ids: string[] }[];
  extras: Partial<Record<SampleExtraKind, { amountMinor: number; equal: boolean }>>;
}

interface StepBase { id: string; scenario: string; feature?: Feature }
export type Step =
  | (StepBase & { t: 'expense'; fields: ExpenseFields; items?: SampleItems })
  | (StepBase & { t: 'update'; fields: ExpenseFields }) // replaces the expense with the same id (revision +1)
  | (StepBase & { t: 'delete'; expenseId: string })
  | (StepBase & { t: 'addPerson'; personKey: string; effectiveFrom: LocalDate })
  | (StepBase & { t: 'leave'; personKey: string })
  | (StepBase & { t: 'recurring'; fields: RecurringFields })
  | (StepBase & { t: 'settlementRequest'; requestId: string; fromKey: string; toKey: string; amountMinor: number })
  | (StepBase & { t: 'receipt'; expenseId: string; receiptId: string })
  | (StepBase & { t: 'approval'; enabled: boolean });

export interface Plan {
  runId: string;
  key: 'main' | 'jpy' | 'approval' | 'sample' | 'goa' | 'flat';
  groupId: string;
  name: string;
  description: string;
  currency: string;
  timeZone: string;
  startDate: LocalDate;
  today: LocalDate;
  people: PersonSpec[];
  /** person keys: the seed account (creator), the phone's person, and the person a second throwaway account owns. */
  ownerKey: string;
  phoneKey: string;
  secondKey?: string;
  steps: Step[];
}

export interface SeedOptions {
  runId: string;
  /** Epoch millis; only used for rateEnteredAt and "today". */
  now: number;
  /** Shown in group names, e.g. "2026-10-15 14:32". */
  stamp: string;
  extraGroups: readonly ('jpy' | 'approval')[];
  phoneName?: string;
}

export const personId = (runId: string, key: string) => `${runId}-${key}`;

export function shiftDate(d: LocalDate, days: number): LocalDate {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day + days)).toISOString().slice(0, 10);
}

// ---- building blocks ----------------------------------------------------------------------------------------------

interface Ctx { runId: string; now: number; currency: string; planKey: Plan['key'] }

interface ExpenseInput {
  id: string; desc: string; date: LocalDate; payer: string; amount: number; // minor units of `cur`
  cur?: string; rate?: string; mode?: SplitMode; ids?: string[]; shares?: { key: string; value: number | string }[];
  payers?: { key: string; amount: number }[]; cat?: string; receiptId?: string;
}

const expenseId = (c: Ctx, id: string) => `${c.runId}-${c.planKey}-${id}`;

function mk(c: Ctx, o: ExpenseInput): ExpenseFields {
  const P = (k: string) => personId(c.runId, k);
  const cur = o.cur ?? c.currency;
  const same = cur === c.currency;
  const rate = same ? '1' : o.rate!;
  const converted = same ? { ok: true as const, value: o.amount } : convertMinor(o.amount, cur, rate, c.currency);
  if (!converted.ok) throw new Error(`Bad conversion for ${o.id}`);
  const mode = o.mode ?? 'AUTO_ELIGIBLE';
  const raw = {
    expenseId: expenseId(c, o.id),
    description: o.desc,
    expenseDate: o.date,
    payerParticipantId: P(o.payer),
    splitMode: mode,
    ...(mode === 'EXPLICIT_EQUAL' && { explicitParticipantIds: (o.ids ?? []).map(P) }),
    ...(o.shares && { splitShares: o.shares.map((s) => ({ participantId: P(s.key), value: s.value })) as SplitShare[] }),
    ...(o.payers && { payerContributions: o.payers.map((p) => ({ participantId: P(p.key), amountMinor: p.amount })) as PayerContribution[] }),
    originalCurrencyCode: cur,
    originalAmountMinor: o.amount,
    originalCurrencyExponent: currencyExponent(cur),
    rateToGroupCurrency: rate,
    rateSource: same ? 'SAME_CURRENCY' : 'MANUAL',
    rateEnteredAt: c.now,
    convertedGroupAmountMinor: converted.value,
    categoryId: o.cat ?? 'other',
    categorySource: 'USER',
    ...(o.receiptId && { receiptId: o.receiptId }),
  };
  return parseExpenseFields(raw); // the server's own parser: canonical form, and a bad plan fails here, not on the wire
}

const repayment = (c: Ctx, id: string, desc: string, date: LocalDate, from: string, to: string, amount: number): ExpenseFields =>
  parseExpenseFields({
    expenseId: expenseId(c, id),
    ...repaymentFields({ from: personId(c.runId, from), to: personId(c.runId, to), amountMinor: amount, currencyCode: c.currency, date, note: desc, now: c.now }),
  });

const ADV: Feature = 'advancedSplits';

// ---- plans --------------------------------------------------------------------------------------------------------

function header(o: SeedOptions, key: Plan['key'], suffix: string, currency: string, timeZone: string, startOffset: number, people: PersonSpec[]) {
  const today = todayIn(timeZone, new Date(o.now));
  return {
    runId: o.runId, key, groupId: `qa-${o.runId}-${key}`, name: `QA Seed ${o.stamp}${suffix}`,
    description: 'Created by scripts/seed-test-group.ts. Safe to delete.',
    currency, timeZone, today, startDate: shiftDate(today, -startOffset), people,
  };
}

function mainPlan(o: SeedOptions): Plan {
  const you = o.phoneName ?? 'Me (phone)';
  const people: PersonSpec[] = [
    { key: 'bot', name: 'QA Bot' }, { key: 'you', name: you }, { key: 'asha', name: 'Asha' }, { key: 'ravi', name: 'Ravi' },
    { key: 'zoe', name: 'Zoë 🎉 Müller' }, { key: 'gita', name: 'Gone Gita' },
  ];
  const h = header(o, 'main', '', 'INR', 'Asia/Kolkata', 100, people);
  const T = h.today;
  const d = (n: number) => shiftDate(T, n);
  const c: Ctx = { runId: o.runId, now: o.now, currency: 'INR', planKey: 'main' };
  const larry: PersonSpec = { key: 'larry', name: 'Late Larry', lateFrom: d(-10) };
  h.people.push(larry);
  const rs = (n: number) => n * 100; // rupees to paise
  const steps: Step[] = [];
  const ex = (id: string, scenario: string, o2: Omit<ExpenseInput, 'id'>, feature?: Feature) =>
    steps.push({ t: 'expense', id, scenario, feature, fields: mk(c, { ...o2, id }) });

  steps.push({ t: 'addPerson', id: 'larry', scenario: 'Late joiner (joins 10 days ago)', personKey: 'larry', effectiveFrom: larry.lateFrom! });

  ex('equal-all', 'Equal split, everyone (auto)', { desc: '[QA] Equal split - everyone (auto)', date: d(-40), payer: 'bot', amount: rs(1200), cat: 'food' });
  ex('equal-3', 'Equal split, chosen people', { desc: '[QA] Equal split - Asha, Ravi, Zoë only', date: d(-38), payer: 'asha', amount: rs(900), mode: 'EXPLICIT_EQUAL', ids: ['asha', 'ravi', 'zoe'], cat: 'groceries' });
  ex('round-3', 'Rounding edge', { desc: '[QA] Rounding edge - Rs 100 among 3', date: d(-36), payer: 'bot', amount: rs(100), mode: 'EXPLICIT_EQUAL', ids: ['you', 'asha', 'ravi'], cat: 'tips' });
  ex('exact', 'Exact split', { desc: '[QA] Exact split 70/30 (you 700, Asha 300)', date: d(-34), payer: 'you', amount: rs(1000), mode: 'EXACT', shares: [{ key: 'you', value: rs(700) }, { key: 'asha', value: rs(300) }], cat: 'shopping' }, ADV);
  ex('percent', 'Percentage split', { desc: '[QA] Percent split 50/30/20 (Bot/Ravi/Zoë)', date: d(-32), payer: 'bot', amount: rs(2000), mode: 'PERCENT', shares: [{ key: 'bot', value: '50' }, { key: 'ravi', value: '30' }, { key: 'zoe', value: '20' }], cat: 'stay' }, ADV);
  ex('weighted', 'Weighted shares', { desc: '[QA] Weighted shares 1:2:3 (you/Asha/Zoë)', date: d(-30), payer: 'ravi', amount: rs(1800), mode: 'WEIGHTED', shares: [{ key: 'you', value: 1 }, { key: 'asha', value: 2 }, { key: 'zoe', value: 3 }], cat: 'travel' }, ADV);
  ex('multi-payer', 'Multiple payers', { desc: '[QA] Multiple payers - you paid 600, Asha 400', date: d(-28), payer: 'you', amount: rs(1000), payers: [{ key: 'you', amount: rs(600) }, { key: 'asha', amount: rs(400) }], cat: 'fuel' }, ADV);

  const bill = itemizeShares([
    { name: 'Paneer', amountMinor: rs(320), assignees: [{ participantId: personId(o.runId, 'you'), weight: 1 }, { participantId: personId(o.runId, 'asha'), weight: 1 }] },
    { name: 'Biryani', amountMinor: rs(450), assignees: [{ participantId: personId(o.runId, 'ravi'), weight: 1 }] },
    { name: 'Mojito x2', amountMinor: rs(360), assignees: [{ participantId: personId(o.runId, 'zoe'), weight: 1 }, { participantId: personId(o.runId, 'you'), weight: 1 }] },
  ], [{ kind: 'TAX', amountMinor: rs(56.5), mode: 'PROPORTIONAL' }, { kind: 'TIP', amountMinor: rs(50), mode: 'EQUAL' }]);
  const id = (pid: string) => pid.slice(o.runId.length + 1);
  ex('itemized', 'Itemized receipt result', {
    desc: '[QA] Itemized receipt - items + 5% GST + Rs 50 tip (exact)', date: d(-26), payer: 'bot', amount: bill.totalMinor, mode: 'EXACT',
    shares: bill.shares.map((s) => ({ key: id(s.participantId), value: s.value })), cat: 'food',
  }, ADV);
  ex('foreign', 'Foreign currency', { desc: '[QA] Foreign currency - USD 45.50 at 83.25', date: d(-24), payer: 'asha', amount: 4550, cur: 'USD', rate: '83.25', cat: 'entertainment' });

  ex('before-larry', 'Late joiner: earlier expense excludes him', { desc: '[QA] Before Larry joined (auto, excludes Larry)', date: d(-20), payer: 'ravi', amount: rs(600), cat: 'food' });
  ex('after-larry', 'Late joiner: later expense includes him', { desc: '[QA] After Larry joined (auto, includes Larry)', date: d(-5), payer: 'larry', amount: rs(700), cat: 'food' });

  ex('gita-last', 'Participant who left: last shared expense', { desc: '[QA] Gita still shares this one (auto)', date: d(-3), payer: 'gita', amount: rs(800), cat: 'food' });
  steps.push({ t: 'leave', id: 'gita-leaves', scenario: 'Participant who left (Gita, from today)', personKey: 'gita' });
  ex('after-gita', 'Participant who left: later expense excludes her', { desc: '[QA] After Gita left (auto, excludes Gita)', date: T, payer: 'asha', amount: rs(500), cat: 'food' });

  BUILT_IN_CATEGORIES.forEach((cat, i) => {
    const payers = ['bot', 'you', 'asha', 'ravi'];
    ex(`cat-${cat.id}`, 'Category variety', { desc: `[QA] Category: ${cat.label}`, date: d(-14 - i), payer: payers[i % 4], amount: rs(150 + 25 * i), cat: cat.id });
  });

  ex('backdated', 'Backdated', { desc: '[QA] Backdated - 95 days ago, near group start', date: d(-95), payer: 'bot', amount: rs(350), cat: 'stay' });
  ex('future', 'Future-dated', { desc: '[QA] Future-dated - 10 days from now', date: d(10), payer: 'you', amount: rs(450), cat: 'travel' });
  ex('large', 'Large amount', { desc: '[QA] Large amount - Rs 12,34,567.89', date: d(-12), payer: 'bot', amount: 123456789, mode: 'EXPLICIT_EQUAL', ids: ['bot', 'you', 'asha'], cat: 'stay' });
  ex('tiny', 'Tiny amount', { desc: '[QA] Tiny amount - Rs 0.01 among 3', date: d(-11), payer: 'ravi', amount: 1, mode: 'EXPLICIT_EQUAL', ids: ['you', 'asha', 'ravi'], cat: 'other' });
  ex('unicode', 'Unicode and emoji', { desc: '[QA] Unicode: café ñandú 日本語 🍣🎉 مرحبا', date: d(-9), payer: 'zoe', amount: rs(260), cat: 'food' });
  ex('long', 'Long description', { desc: ('[QA] Long description (100 chars) ' + 'abcdefghij'.repeat(10)).slice(0, 100), date: d(-8), payer: 'bot', amount: rs(130), cat: 'other' });

  const receiptId = `${o.runId}-rcpt`;
  ex('with-receipt', 'Receipt attached', { desc: '[QA] Receipt attached (1x1 test photo)', date: d(-7), payer: 'bot', amount: rs(275), receiptId, cat: 'shopping' });
  steps.push({ t: 'receipt', id: 'receipt-upload', scenario: 'Receipt attached', expenseId: expenseId(c, 'with-receipt'), receiptId });

  ex('deleted', 'Deleted expense', { desc: '[QA] Deleted expense (hidden; see History)', date: d(-6), payer: 'asha', amount: rs(777), cat: 'other' });
  steps.push({ t: 'delete', id: 'deleted-del', scenario: 'Deleted expense', expenseId: expenseId(c, 'deleted') });
  ex('edited', 'Edited expense', { desc: '[QA] Edited expense - ORIGINAL (Rs 400)', date: d(-13), payer: 'ravi', amount: rs(400), cat: 'gifts' });
  steps.push({ t: 'update', id: 'edited-upd', scenario: 'Edited expense (revision 2)', fields: mk(c, { id: 'edited', desc: '[QA] Edited expense - now Rs 450 (revision 2)', date: d(-13), payer: 'ravi', amount: rs(450), cat: 'gifts' }) });

  steps.push({ t: 'expense', id: 'repay-1', scenario: 'Repayment recorded', fields: repayment(c, 'repay-1', '[QA] Repayment - Asha paid QA Bot Rs 300', d(-4), 'asha', 'bot', rs(300)) });
  // The QA Bot receives both: since identity item 5 a repayment between two people who haven't joined needs their consent.
  steps.push({ t: 'expense', id: 'repay-2', scenario: 'Repayment recorded', fields: repayment(c, 'repay-2', '[QA] Repayment - Zoë paid QA Bot Rs 150', d(-2), 'zoe', 'bot', rs(150)) });

  steps.push({ t: 'settlementRequest', id: 'request', scenario: 'Open settlement request (Ravi to QA Bot)', feature: 'settlementRequests', requestId: `${o.runId}-req`, fromKey: 'ravi', toKey: 'bot', amountMinor: rs(250) });

  const rec = (id: string, scenario: string, desc: string, amount: number, frequency: RecurringFields['frequency'], startDate: LocalDate, doneThrough: LocalDate | null): Step => ({
    t: 'recurring', id, scenario, feature: 'recurringExpenses',
    fields: parseRecurringFields({
      recurringId: `${o.runId}-${id}`, description: desc, originalAmountMinor: amount, originalCurrencyCode: 'INR', payerParticipantId: personId(o.runId, 'bot'),
      splitMode: 'AUTO_ELIGIBLE', categoryId: 'utilities', frequency, interval: 1, startDate, endDate: null, doneThrough,
    }),
  });
  steps.push(rec('rec-due', 'Recurring template due now', '[QA] Recurring due now - monthly rent Rs 5,000', rs(5000), 'MONTHLY', T, null));
  steps.push(rec('rec-skipped', 'Recurring with a skipped occurrence', '[QA] Recurring, first occurrence skipped - weekly Rs 200', rs(200), 'WEEKLY', d(-7), d(-7)));

  return { ...h, ownerKey: 'bot', phoneKey: 'you', secondKey: 'ravi', steps };
}

function jpyPlan(o: SeedOptions): Plan {
  const people: PersonSpec[] = [{ key: 'bot', name: 'QA Bot' }, { key: 'you', name: o.phoneName ?? 'Me (phone)' }, { key: 'asha', name: 'Asha' }];
  const h = header(o, 'jpy', ' (JPY)', 'JPY', 'Asia/Tokyo', 30, people);
  const d = (n: number) => shiftDate(h.today, -n);
  const c: Ctx = { runId: o.runId, now: o.now, currency: 'JPY', planKey: 'jpy' };
  const steps: Step[] = [];
  const ex = (id: string, scenario: string, o2: Omit<ExpenseInput, 'id'>, feature?: Feature) =>
    steps.push({ t: 'expense', id, scenario, feature, fields: mk(c, { ...o2, id }) });
  ex('equal', 'Zero-decimal equal split', { desc: '[QA] JPY equal split - 1000 among 3 (334/333/333)', date: d(20), payer: 'bot', amount: 1000, cat: 'food' });
  ex('exact', 'Zero-decimal exact split', { desc: '[QA] JPY exact 70/30 of 10,000', date: d(18), payer: 'you', amount: 10000, mode: 'EXACT', shares: [{ key: 'you', value: 7000 }, { key: 'asha', value: 3000 }], cat: 'shopping' }, ADV);
  ex('percent', 'Zero-decimal percent split', { desc: '[QA] JPY percent 33.3/33.3/33.4 of 5,000', date: d(16), payer: 'asha', amount: 5000, mode: 'PERCENT', shares: [{ key: 'bot', value: '33.3' }, { key: 'you', value: '33.3' }, { key: 'asha', value: '33.4' }], cat: 'travel' }, ADV);
  ex('weighted', 'Zero-decimal weighted split', { desc: '[QA] JPY weighted 1:1:2 of 3,001', date: d(14), payer: 'bot', amount: 3001, mode: 'WEIGHTED', shares: [{ key: 'bot', value: 1 }, { key: 'you', value: 1 }, { key: 'asha', value: 2 }], cat: 'stay' }, ADV);
  ex('tiny', 'Zero-decimal tiny amount', { desc: '[QA] JPY tiny - 1 yen among 3', date: d(12), payer: 'you', amount: 1, cat: 'other' });
  ex('large', 'Zero-decimal large amount', { desc: '[QA] JPY large - 98,765,432', date: d(10), payer: 'bot', amount: 98765432, mode: 'EXPLICIT_EQUAL', ids: ['bot', 'you'], cat: 'stay' });
  ex('usd', 'Foreign currency into zero-decimal', { desc: '[QA] USD 20.00 at 149.85 into JPY (2,997)', date: d(8), payer: 'asha', amount: 2000, cur: 'USD', rate: '149.85', cat: 'entertainment' });
  ex('multi', 'Zero-decimal multiple payers', { desc: '[QA] JPY multiple payers - you 2000, Asha 1000', date: d(6), payer: 'you', amount: 3000, payers: [{ key: 'you', amount: 2000 }, { key: 'asha', amount: 1000 }], cat: 'food' }, ADV);
  steps.push({ t: 'expense', id: 'repay', scenario: 'Zero-decimal repayment', fields: repayment(c, 'repay', '[QA] JPY repayment - Asha paid QA Bot 500', d(2), 'asha', 'bot', 500) });
  return { ...h, ownerKey: 'bot', phoneKey: 'you', steps };
}

function approvalPlan(o: SeedOptions): Plan {
  const people: PersonSpec[] = [{ key: 'bot', name: 'QA Bot' }, { key: 'you', name: o.phoneName ?? 'Me (phone)' }, { key: 'asha', name: 'Asha' }];
  const h = header(o, 'approval', ' (approval)', 'INR', 'Asia/Kolkata', 30, people);
  const d = (n: number) => shiftDate(h.today, -n);
  const c: Ctx = { runId: o.runId, now: o.now, currency: 'INR', planKey: 'approval' };
  const steps: Step[] = [];
  const ex = (id: string, desc: string, date: LocalDate, payer: string, amount: number) =>
    steps.push({ t: 'expense', id, scenario: 'Approval-required group expense', fields: mk(c, { id, desc, date, payer, amount, cat: 'food' }) });
  ex('one', '[QA] Approval group - try editing this (needs approval)', d(10), 'bot', 90000);
  ex('two', '[QA] Approval group - try deleting this (needs approval)', d(8), 'asha', 60000);
  ex('three', '[QA] Approval group - paid by you', d(6), 'you', 45000);
  steps.push({ t: 'approval', id: 'approval-on', scenario: 'Approval required switched on', enabled: true });
  return { ...h, ownerKey: 'bot', phoneKey: 'you', steps };
}

// The sample's foreign-currency expense, by group currency: a believable rate, or none for other currencies.
const SAMPLE_FOREIGN: Record<string, { cur: string; minor: number; rate: string }> = {
  INR: { cur: 'USD', minor: 2400, rate: '84' },
  USD: { cur: 'EUR', minor: 2200, rate: '1.08' },
  EUR: { cur: 'USD', minor: 2400, rate: '0.92' },
  GBP: { cur: 'EUR', minor: 2200, rate: '0.85' },
};

export interface SampleOptions { runId: string; now: number; currency: string; timeZone: string; youName: string; groupName: string }

/**
 * The in-app "Try with a sample group": a weekend trip with no QA wording that shows one of each everyday case: equal
 * splits, a split among some people, by amount, by percentage, by shares, item by item with tax and tip, two payers,
 * a foreign currency, a late joiner, an edited and a deleted expense (History), a recurring expense and a repayment.
 * Steps with `feature` need that server flag; the app skips them when the flag is off (data/sampleGroup.ts). The
 * signed-in person is `you` (the creator); the rest are unclaimed placeholders.
 */
export function buildSamplePlan(o: SampleOptions): Plan {
  const today = todayIn(o.timeZone, new Date(o.now));
  const d = (n: number) => shiftDate(today, -n);
  const people: PersonSpec[] = [
    { key: 'you', name: o.youName }, { key: 'asha', name: 'Asha' }, { key: 'ravi', name: 'Ravi' }, { key: 'meera', name: 'Meera' },
    { key: 'dev', name: 'Dev', lateFrom: d(3) },
  ];
  const c: Ctx = { runId: o.runId, now: o.now, currency: o.currency, planKey: 'sample' };
  const unit = 10 ** currencyExponent(o.currency);
  const amt = (n: number) => n * unit; // whole currency units to minor units
  const steps: Step[] = [];
  const add = (id: string, desc: string, x: Omit<ExpenseInput, 'id' | 'desc' | 'amount'> & { amount: number }, feature?: Feature, items?: SampleItems) =>
    steps.push({ t: 'expense', id, scenario: desc, ...(feature && { feature }), ...(items && { items }), fields: mk(c, { ...x, id, desc, amount: amt(x.amount) }) });
  const P = (k: string) => personId(o.runId, k);

  add('stay', 'Beach stay', { date: d(6), payer: 'you', amount: 6000, cat: 'stay' });
  add('cab', 'Airport cab', { date: d(6), payer: 'asha', amount: 1200, cat: 'travel' });
  const foreign = SAMPLE_FOREIGN[o.currency];
  if (foreign) {
    const x = { id: 'dutyfree', desc: `Duty-free chocolates (${foreign.cur})`, date: d(6), payer: 'asha', amount: foreign.minor, cur: foreign.cur, rate: foreign.rate, cat: 'shopping' };
    steps.push({ t: 'expense', id: x.id, scenario: x.desc, fields: mk(c, x) });
  }
  // The creating phone also remembers these rows (SampleItems), so the dinner reopens in "By item".
  const dinner: SampleItems = {
    items: [
      { name: 'Fish thali', amountMinor: amt(450), ids: [P('you')] },
      { name: 'Prawn curry', amountMinor: amt(520), ids: [P('asha'), P('ravi')] },
      { name: 'Veg biryani', amountMinor: amt(380), ids: [P('meera')] },
      { name: 'Fresh juice x4', amountMinor: amt(240), ids: ['you', 'asha', 'ravi', 'meera'].map(P) },
    ],
    extras: { TAX: { amountMinor: amt(80), equal: false }, TIP: { amountMinor: amt(100), equal: true } },
  };
  const bill = itemizeShares(
    dinner.items.map((i) => ({ name: i.name, amountMinor: i.amountMinor, assignees: i.ids.map((participantId) => ({ participantId, weight: 1 })) })),
    Object.entries(dinner.extras).map(([kind, x]) => ({ kind: kind as SampleExtraKind, amountMinor: x!.amountMinor, mode: x!.equal ? 'EQUAL' as const : 'PROPORTIONAL' as const })),
  );
  const key = (pid: string) => pid.slice(o.runId.length + 1);
  add('dinner', 'Dinner at the shack, item by item', {
    date: d(5), payer: 'ravi', amount: bill.totalMinor / unit, cat: 'food', mode: 'EXACT', shares: bill.shares.map((s) => ({ key: key(s.participantId), value: s.value })),
  }, ADV, dinner);
  add('scooters', 'Scooter rental, by amount', {
    date: d(5), payer: 'you', amount: 1500, cat: 'travel', mode: 'EXACT', shares: [{ key: 'asha', value: amt(400) }, { key: 'ravi', value: amt(600) }, { key: 'meera', value: amt(500) }],
  }, ADV);
  add('fuel', 'Fuel', { date: d(5), payer: 'ravi', amount: 900, cat: 'fuel' });
  steps.push({ t: 'update', id: 'fuel-edit', scenario: 'Fuel (edited)', fields: mk(c, { id: 'fuel', desc: 'Fuel (amount corrected)', date: d(5), payer: 'ravi', amount: amt(1100), cat: 'fuel' }) });
  add('snacks', 'Snacks and water', { date: d(4), payer: 'meera', amount: 600, cat: 'groceries', mode: 'EXPLICIT_EQUAL', ids: ['meera', 'asha'] });
  add('souvenirs', 'Souvenirs, by percentage', {
    date: d(4), payer: 'asha', amount: 2000, cat: 'shopping', mode: 'PERCENT', shares: [{ key: 'you', value: '50' }, { key: 'asha', value: '30' }, { key: 'meera', value: '20' }],
  }, ADV);
  add('parking', 'Parking (added twice by mistake)', { date: d(4), payer: 'you', amount: 200, cat: 'travel' });
  steps.push({ t: 'delete', id: 'parking-del', scenario: 'Deleted expense', expenseId: expenseId(c, 'parking') });
  steps.push({ t: 'addPerson', id: 'dev', scenario: 'Dev joined late', personKey: 'dev', effectiveFrom: d(3) });
  add('boat', 'Boat ride', { date: d(3), payer: 'you', amount: 3200, cat: 'entertainment' });
  add('scuba', 'Scuba diving, paid by two', {
    date: d(2), payer: 'you', amount: 8000, cat: 'entertainment', payers: [{ key: 'you', amount: amt(5000) }, { key: 'ravi', amount: amt(3000) }],
  }, ADV);
  add('groceries', 'Villa groceries, by shares', {
    date: d(2), payer: 'meera', amount: 1800, cat: 'groceries', mode: 'WEIGHTED', shares: [{ key: 'you', value: 1 }, { key: 'asha', value: 1 }, { key: 'ravi', value: 2 }, { key: 'meera', value: 2 }],
  }, ADV);
  steps.push({ t: 'expense', id: 'repay', scenario: 'Asha paid you back', fields: repayment(c, 'repay', 'Asha paid you back', d(1), 'asha', 'you', amt(500)) });
  steps.push({
    t: 'recurring', id: 'cleaning', scenario: 'Villa cleaning, every week', feature: 'recurringExpenses',
    fields: parseRecurringFields({
      recurringId: `${o.runId}-cleaning`, description: 'Villa cleaning, every week', originalAmountMinor: amt(500), originalCurrencyCode: o.currency,
      payerParticipantId: P('you'), splitMode: 'AUTO_ELIGIBLE', categoryId: 'utilities', frequency: 'WEEKLY', interval: 1, startDate: today, endDate: null, doneThrough: null,
    }),
  });
  return {
    runId: o.runId, key: 'sample', groupId: `sample-${o.runId}`, name: o.groupName, description: 'A sample group to try the app. Delete it any time.',
    currency: o.currency, timeZone: o.timeZone, startDate: d(10), today, people, ownerKey: 'you', phoneKey: 'you', steps,
  };
}

/** Store-listing screenshots: two believable groups with round amounts, no QA wording, nothing behind a server flag. */
export function buildMarketingPlans(o: SeedOptions): Plan[] {
  const you = o.phoneName ?? 'Arjun';
  const make = (key: 'goa' | 'flat', name: string, description: string, people: PersonSpec[], startOffset: number, build: (add: AddFn, d: (n: number) => LocalDate, c: Ctx, steps: Step[]) => void): Plan => {
    const h = { ...header(o, key, '', 'INR', 'Asia/Kolkata', startOffset, people), name, description };
    const c: Ctx = { runId: o.runId, now: o.now, currency: 'INR', planKey: key };
    const steps: Step[] = [];
    const add: AddFn = (id, desc, daysAgo, payer, rupees, cat, ids) =>
      steps.push({ t: 'expense', id, scenario: desc, fields: mk(c, { id, desc, date: shiftDate(h.today, -daysAgo), payer, amount: rupees * 100, cat, ...(ids && { mode: 'EXPLICIT_EQUAL' as const, ids }) }) });
    build(add, (n) => shiftDate(h.today, -n), c, steps);
    return { ...h, ownerKey: 'priya', phoneKey: 'you', steps };
  };
  type AddFn = (id: string, desc: string, daysAgo: number, payer: string, rupees: number, cat: string, ids?: string[]) => void;
  const goa = make('goa', 'Goa Trip', 'Long weekend in Goa', [
    { key: 'priya', name: 'Priya' }, { key: 'you', name: you }, { key: 'asha', name: 'Asha' }, { key: 'ravi', name: 'Ravi' }, { key: 'meera', name: 'Meera' },
  ], 9, (add, d, c, steps) => {
    add('stay', 'Beach villa, 3 nights', 8, 'priya', 18000, 'stay');
    add('cab', 'Airport cab', 8, 'asha', 1800, 'travel');
    add('dinner1', 'Dinner at the beach shack', 7, 'ravi', 3600, 'food');
    add('scooters', 'Scooter rentals', 6, 'you', 2400, 'travel', ['you', 'priya', 'asha']);
    add('fuel', 'Petrol', 6, 'you', 800, 'fuel');
    add('boat', 'Dolphin boat ride', 5, 'meera', 4000, 'entertainment');
    add('brunch', 'Brunch at the cafe', 4, 'priya', 2750, 'food');
    add('market', 'Flea market gifts', 3, 'asha', 1500, 'gifts', ['asha', 'meera']);
    add('dinner2', 'Farewell dinner', 2, 'you', 4200, 'food');
    steps.push({ t: 'expense', id: 'repay', scenario: 'Ravi paid back', fields: repayment(c, 'repay', 'Ravi paid Priya back', d(1), 'ravi', 'priya', 100000) });
  });
  const flat = make('flat', 'Flat 4B', 'Shared home costs', [
    { key: 'priya', name: 'Priya' }, { key: 'you', name: you }, { key: 'sam', name: 'Sam' },
  ], 20, (add) => {
    add('rent', 'October rent', 18, 'priya', 36000, 'stay');
    add('wifi', 'WiFi bill', 14, 'you', 1200, 'utilities');
    add('power', 'Electricity bill', 10, 'sam', 2850, 'utilities');
    add('veg', 'Groceries', 5, 'you', 1640, 'groceries');
    add('clean', 'Cleaning supplies', 2, 'priya', 780, 'groceries');
  });
  return [goa, flat];
}

export function buildPlans(o: SeedOptions): Plan[] {
  return [mainPlan(o), ...(o.extraGroups.includes('jpy') ? [jpyPlan(o)] : []), ...(o.extraGroups.includes('approval') ? [approvalPlan(o)] : [])];
}

// ---- replay and expected balances ---------------------------------------------------------------------------------

export interface Replay {
  participants: Participant[];
  expenses: Expense[];
  /** Steps the server would refuse for this plan (a bug in the plan, caught before any network call). */
  problems: string[];
}

/** The state the server ends in after the steps that were not skipped, using the domain's own checks. */
export function replay(plan: Plan, skipped: ReadonlySet<string> = new Set()): Replay {
  const pid = (key: string) => personId(plan.runId, key);
  const person = (p: PersonSpec, from: LocalDate): Participant =>
    ({ participantId: pid(p.key), displayName: p.name, effectiveFromDate: from, joiningPolicy: 'PROSPECTIVE' });
  const people = new Map<string, Participant>();
  for (const p of plan.people) if (!p.lateFrom) people.set(pid(p.key), person(p, plan.startDate));
  const expenses = new Map<string, Expense>();
  const problems: string[] = [];
  const inGroup = { groupCurrencyCode: plan.currency, accountingStartDate: plan.startDate };
  const check = (step: Step, f: ExpenseFields) => {
    const problem = checkExpenseInGroup(f, inGroup, [...people.values()]);
    if (problem) problems.push(`${step.id}: ${JSON.stringify(problem)}`);
  };

  for (const step of plan.steps) {
    if (skipped.has(step.id)) continue;
    switch (step.t) {
      case 'addPerson':
        people.set(pid(step.personKey), person(plan.people.find((p) => p.key === step.personKey)!, step.effectiveFrom));
        break;
      case 'expense':
        check(step, step.fields);
        expenses.set(step.fields.expenseId, step.fields);
        break;
      case 'update':
        if (!expenses.has(step.fields.expenseId)) break;
        check(step, step.fields);
        expenses.set(step.fields.expenseId, step.fields);
        break;
      case 'delete': {
        const cur = expenses.get(step.expenseId);
        if (cur) expenses.set(step.expenseId, { ...cur, deletedAt: true });
        break;
      }
      case 'leave': {
        const p = people.get(pid(step.personKey))!;
        const leftDate = participationBoundary(p.participantId, [...expenses.values()], [...people.values()], plan.startDate, plan.today);
        people.set(p.participantId, { ...p, leftDate });
        break;
      }
      default:
        break; // recurring templates, requests, receipts and approval never change balances
    }
  }
  return { participants: [...people.values()], expenses: [...expenses.values()], problems };
}

export interface BalanceRow { key: string; name: string; paidMinor: number; shareMinor: number; settledMinor: number; balanceMinor: number }

export function expectedBalances(plan: Plan, skipped: ReadonlySet<string> = new Set()) {
  const r = replay(plan, skipped);
  const summary = summarize(r.expenses, r.participants, plan.startDate);
  const prefix = plan.runId;
  const rows: BalanceRow[] = plan.people
    .filter((p) => summary.people.has(personId(prefix, p.key)))
    .map((p) => {
      const t = summary.people.get(personId(prefix, p.key))!;
      return { key: p.key, name: p.name, paidMinor: t.paidMinor, shareMinor: t.shareMinor, settledMinor: t.settledMinor ?? 0, balanceMinor: t.balanceMinor };
    });
  const nameOf = new Map(plan.people.map((p) => [personId(prefix, p.key), p.name]));
  const transfers: (Transfer & { fromName: string; toName: string })[] = suggestTransfers(summary.people)
    .map((t) => ({ ...t, fromName: nameOf.get(t.fromParticipantId) ?? t.fromParticipantId, toName: nameOf.get(t.toParticipantId) ?? t.toParticipantId }));
  return { rows, totalMinor: summary.totalMinor, transfers, problems: r.problems };
}
