import { buildSamplePlan, expectedBalances, personId, replay } from '../src/domain/seedScenarios';
import { applyPlanSteps, isCloudSample } from '../src/data/sampleGroup';

const NOW = Date.UTC(2026, 9, 18, 12);
const plan = (currency = 'INR') => buildSamplePlan({ runId: 'abc123', now: NOW, currency, timeZone: 'Asia/Kolkata', youName: 'You', groupName: 'Sample group' });
const NAMES: Record<string, string> = {
  expense: 'v2CreateExpense', update: 'v2UpdateExpense', delete: 'v2DeleteExpense', addPerson: 'v2AddParticipant', recurring: 'v2CreateRecurring',
};

describe('sample plan', () => {
  it('is valid, has no QA wording, and only uses steps the app can send', () => {
    const p = plan();
    expect(replay(p).problems).toEqual([]);
    const words = [p.name, p.description, ...p.people.map((x) => x.name), ...p.steps.map((s) => s.scenario)].join(' ');
    expect(words).not.toMatch(/QA|\[|Bot/);
    expect(isCloudSample(p.groupId)).toBe(true);
    expect(p.people.map((x) => x.name)).toEqual(['You', 'Asha', 'Ravi', 'Meera', 'Dev']);
    expect(p.steps.every((s) => s.t in NAMES)).toBe(true);
  });

  it('shows one of each everyday case', () => {
    const fields = plan().steps.flatMap((s) => (s.t === 'expense' ? [s.fields] : []));
    const modes = new Set(fields.map((f) => f.splitMode));
    for (const m of ['AUTO_ELIGIBLE', 'EXPLICIT_EQUAL', 'EXACT', 'PERCENT', 'WEIGHTED']) expect(modes).toContain(m);
    expect(fields.some((f) => f.payerContributions?.length === 2)).toBe(true);
    expect(fields.some((f) => f.originalCurrencyCode === 'USD')).toBe(true);
    const kinds = plan().steps.map((s) => s.t);
    for (const k of ['update', 'delete', 'addPerson', 'recurring']) expect(kinds).toContain(k);
  });

  it('balances to zero and scales amounts to the currency exponent', () => {
    for (const cur of ['INR', 'USD', 'JPY', 'AED']) {
      const b = expectedBalances(plan(cur));
      expect(b.rows.reduce((sum, r) => sum + r.balanceMinor, 0)).toBe(0);
      expect(b.problems).toEqual([]);
    }
    // Neither has a foreign-currency example, so the totals differ only by the exponent.
    expect(expectedBalances(plan('AED')).totalMinor).toBe(expectedBalances(plan('JPY')).totalMinor * 100);
    expect(plan('JPY').steps.some((s) => s.t === 'expense' && s.fields.originalCurrencyCode !== 'JPY')).toBe(false);
  });

  it('is not mistaken for the local sample trip', () => {
    expect(isCloudSample('local:sample-trip')).toBe(false);
  });
});

describe('applyPlanSteps', () => {
  it('sends one command per step with stable operation ids and the plan group id', async () => {
    const p = plan();
    const calls: { name: string; data: any }[] = [];
    const call = async (name: string, data: unknown) => { calls.push({ name, data }); return { revision: 1 }; };
    const r = await applyPlanSteps(call, p, () => true);
    expect(r.skipped).toEqual([]);
    expect(calls.map((c) => c.name)).toEqual(p.steps.map((s) => NAMES[s.t]));
    expect(calls.every((c) => c.data.groupId === p.groupId)).toBe(true);
    expect(calls.map((c) => c.data.operationId)).toEqual(p.steps.map((s) => `abc123-sample-${s.id}`));
    expect(calls[0].data.expense.payerParticipantId).toBe(personId('abc123', 'you'));
    // Same plan again gives the same ids, so a retry replays on the server.
    const again: string[] = [];
    await applyPlanSteps(async (_n, d: any) => { again.push(d.operationId); return { revision: 1 }; }, plan(), () => true);
    expect(again).toEqual(calls.map((c) => c.data.operationId));
  });

  it('leaves out examples whose feature is off on the phone or the server', async () => {
    const p = plan();
    const sent: string[] = [];
    const r = await applyPlanSteps(async (name, d: any) => {
      if (name === 'v2CreateRecurring') throw Object.assign(new Error('off'), { details: { code: 'INVALID_ARGUMENT' } });
      sent.push(d.operationId);
      return { revision: 1 };
    }, p, (f) => f !== 'advancedSplits');
    const flagged = p.steps.filter((s) => s.feature);
    expect(r.skipped).toEqual(flagged.map((s) => s.scenario));
    expect(sent).toEqual(p.steps.filter((s) => !s.feature).map((s) => `abc123-sample-${s.id}`));
  });

  it('stops at the first failing step that is not a switched-off feature', async () => {
    let n = 0;
    const call = async () => { if (++n === 3) throw new Error('boom'); return { revision: 1 }; };
    await expect(applyPlanSteps(call, plan(), () => true)).rejects.toThrow('boom');
    expect(n).toBe(3);
  });
});
