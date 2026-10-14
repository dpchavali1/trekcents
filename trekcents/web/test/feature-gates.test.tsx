import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpenseDialog } from '../src/routes/ExpenseDialog';
import { setLanguage } from '../src/i18n';

// Each experimental flow has its own switch (like the phone): advancedSplits alone offers neither.
const on = vi.hoisted(() => ({ set: new Set<string>() }));
vi.mock('../../src/config/features', async (orig) => ({ ...(await orig<object>()), isEnabled: (f: string) => on.set.has(f) }));

const person = (id: string) => ({ participantId: id, displayName: id, effectiveFromDate: '2026-01-01', joiningPolicy: 'PROSPECTIVE', isActive: true, revision: 1 });
const snap = { status: 'COMPLETE', group: { name: 'Review', groupCurrencyCode: 'INR', accountingStartDate: '2026-01-01', accountingTimeZone: 'UTC' },
  participants: [person('a'), person('b')], categories: [], expenses: [], receipts: [] };
const saved = { expenseId: 'e1', description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1000,
  originalAmountMinor: 1000, originalCurrencyCode: 'INR', originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1,
  categoryId: 'food', categorySource: 'AUTO', revision: 3 };
const mount = (expense: object | null = null) => {
  render(<ExpenseDialog groupId="g" snap={snap as never} uid="u" expense={expense as never} canDelete onDone={() => {}} onCancel={() => {}} />);
  return within(screen.getByRole('dialog'));
};
const flags = (...f: string[]) => { on.set = new Set(f); };

beforeEach(() => { setLanguage('en'); flags(); });
afterEach(cleanup);

describe('web gates for new multiple-payer and itemization flows', () => {
  it('advancedSplits alone offers neither Several people nor By item', () => {
    flags('advancedSplits');
    const d = mount();
    expect(d.getByRole('option', { name: 'By amount' })).toBeTruthy();
    expect(d.queryByRole('option', { name: 'Several people' })).toBeNull();
    expect(d.queryByRole('option', { name: 'By item' })).toBeNull();
  });
  it('multiplePayers (with advancedSplits) offers only Several people', () => {
    flags('advancedSplits', 'multiplePayers');
    const d = mount();
    expect(d.getByRole('option', { name: 'Several people' })).toBeTruthy();
    expect(d.queryByRole('option', { name: 'By item' })).toBeNull();
  });
  it('receiptItemization (with advancedSplits) offers only By item', () => {
    flags('advancedSplits', 'receiptItemization');
    const d = mount();
    expect(d.getByRole('option', { name: 'By item' })).toBeTruthy();
    expect(d.queryByRole('option', { name: 'Several people' })).toBeNull();
  });
  it('the individual switches do nothing without advancedSplits', () => {
    flags('multiplePayers', 'receiptItemization');
    const d = mount();
    expect(d.queryByRole('option', { name: 'Several people' })).toBeNull();
    expect(d.queryByRole('combobox', { name: 'Split between' })).toBeNull();
  });
  it('an expense already paid by several people stays editable with the switch off', () => {
    flags('advancedSplits');
    const d = mount({ ...saved, payerContributions: [{ participantId: 'a', amountMinor: 400 }, { participantId: 'b', amountMinor: 600 }] });
    expect((d.getByLabelText('Paid by') as HTMLSelectElement).value).toBe('SEVERAL');
    expect(d.getByLabelText('a paid (INR)')).toBeTruthy();
  });
  it('an already itemized split (item rows open) keeps its By item choice with the switch off', async () => {
    flags('advancedSplits');
    localStorage.setItem('monisplit.items.v1.e1', JSON.stringify({ v: 1, items: [{ name: 'Pizza', amountText: '6', ids: ['a'] }, { name: 'Beer', amountText: '4', ids: ['b'] }],
      extras: { TAX: { amountText: '', equal: false }, SERVICE: { amountText: '', equal: false }, TIP: { amountText: '', equal: false }, DISCOUNT: { amountText: '', equal: false } }, printedTotalMinor: null }));
    const d = mount({ ...saved, splitMode: 'EXACT', splitShares: [{ participantId: 'a', value: 600 }, { participantId: 'b', value: 400 }] });
    await vi.waitFor(() => expect((d.getAllByLabelText('Item')[0] as HTMLInputElement).value).toBe('Pizza'));
    expect(d.getByRole('option', { name: 'By item' })).toBeTruthy();
    localStorage.clear();
  });
  it('a saved exact split without item rows does not offer By item with the switch off', () => {
    flags('advancedSplits');
    const d = mount({ ...saved, splitMode: 'EXACT', splitShares: [{ participantId: 'a', value: 600 }, { participantId: 'b', value: 400 }] });
    expect(d.queryByRole('option', { name: 'By item' })).toBeNull();
  });
});
