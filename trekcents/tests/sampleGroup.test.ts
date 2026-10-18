import { buildSamplePlan, expectedBalances, personId, replay } from '../src/domain/seedScenarios';
import { applyPlanSteps, isCloudSample } from '../src/data/sampleGroup';

const NOW = Date.UTC(2026, 9, 18, 12);
const plan = (currency = 'INR') => buildSamplePlan({ runId: 'abc123', now: NOW, currency, timeZone: 'Asia/Kolkata', youName: 'You', groupName: 'Sample trip' });

describe('sample plan', () => {
  it('is valid and has no QA wording or server-flagged steps', () => {
    const p = plan();
    expect(replay(p).problems).toEqual([]);
    expect(p.steps.every((s) => !s.feature)).toBe(true);
    const words = [p.name, p.description, ...p.people.map((x) => x.name), ...p.steps.map((s) => s.scenario)].join(' ');
    expect(words).not.toMatch(/QA|\[|Bot/);
    expect(isCloudSample(p.groupId)).toBe(true);
    expect(p.people.map((x) => x.name)).toEqual(['You', 'Asha', 'Ravi', 'Meera']);
  });

  it('balances to zero and scales amounts to the currency exponent', () => {
    for (const cur of ['INR', 'JPY']) {
      const b = expectedBalances(plan(cur));
      expect(b.rows.reduce((sum, r) => sum + r.balanceMinor, 0)).toBe(0);
      expect(b.problems).toEqual([]);
    }
    const inr = expectedBalances(plan('INR')).totalMinor;
    const jpy = expectedBalances(plan('JPY')).totalMinor;
    expect(inr).toBe(jpy * 100);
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
    const r = await applyPlanSteps(call, p);
    expect(r.skipped).toEqual([]);
    expect(calls.map((c) => c.name)).toEqual(p.steps.map(() => 'v2CreateExpense'));
    expect(calls.every((c) => c.data.groupId === p.groupId)).toBe(true);
    expect(calls.map((c) => c.data.operationId)).toEqual(p.steps.map((s) => `abc123-sample-${s.id}`));
    expect(calls[0].data.expense.payerParticipantId).toBe(personId('abc123', 'you'));
    // Same plan again gives the same ids, so a retry replays on the server.
    const again: string[] = [];
    await applyPlanSteps(async (_n, d: any) => { again.push(d.operationId); return { revision: 1 }; }, plan());
    expect(again).toEqual(calls.map((c) => c.data.operationId));
  });

  it('stops at the first failing step', async () => {
    let n = 0;
    const call = async () => { if (++n === 3) throw new Error('boom'); return { revision: 1 }; };
    await expect(applyPlanSteps(call, plan())).rejects.toThrow('boom');
    expect(n).toBe(3);
  });
});
