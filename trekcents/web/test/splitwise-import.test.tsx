import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../src/i18n';

const createExpense = vi.fn();
vi.mock('../src/groups/mutations', () => ({ createExpense: (...a: unknown[]) => createExpense(...a) }));
import { SplitwiseImportPanel } from '../src/routes/SplitwiseImportPanel';

const people = [
  { participantId: 'p1', displayName: 'Alice' },
  { participantId: 'p2', displayName: 'Bob' },
] as never;
const csv = [
  'Date,Description,Category,Cost,Currency,Alice,Bob',
  '10/12/2026,Dinner,Food & drink,90.00,USD,60.00,-60.00',
  '10/13/2026,Taxi,Transportation,20.00,USD,10.00,-10.00',
  '10/14/2026,Alice paid Bob,Payment,20.00,USD,20.00,-20.00',
].join('\n');
const file = (text: string) => new File([text], 'export.csv', { type: 'text/csv' });
const mount = (onImported = vi.fn()) => {
  render(<SplitwiseImportPanel groupId="g1" currencyCode="USD" participants={people} onImported={onImported} />);
  return { onImported, input: document.querySelector('input[type=file]') as HTMLInputElement };
};

beforeEach(() => { setLanguage('en'); createExpense.mockReset(); });
afterEach(cleanup);

describe('SplitwiseImportPanel', () => {
  it('rejects a file that is not a Splitwise export', async () => {
    const { input } = mount();
    await userEvent.upload(input, file('hello\nworld'));
    expect(await screen.findByText("This doesn't look like a Splitwise group CSV export.")).toBeTruthy();
    expect(screen.queryByText('Import expenses')).toBeNull();
  });

  it('shows a summary before confirm: people, currencies, and foreign-currency rows as skipped, never converted', async () => {
    const mixed = [csv, '10/15/2026,Pizza,Food & drink,30.00,EUR,15.00,-15.00'].join('\n');
    const { input } = mount();
    await userEvent.upload(input, file(mixed));
    const box = await screen.findByTestId('import-summary');
    expect(box.textContent).toContain('2 people (0 not matched yet)');
    expect(box.textContent).toContain('Currencies: USD ×2, EUR ×1');
    expect(box.textContent).toContain('2 will be imported');
    expect(box.textContent).toContain('1 skipped: not in USD. They are never converted.');
    expect(box.textContent).toContain('1 payments between people are skipped');
    expect(createExpense).not.toHaveBeenCalled();
  });

  it('names refunds as skipped rather than unreadable (review finding 7)', async () => {
    const { input } = mount();
    await userEvent.upload(input, file([csv, '10/16/2026,Refund,General,-20.00,USD,-10.00,10.00'].join('\n')));
    const box = await screen.findByTestId('import-summary');
    expect(box.textContent).toContain('1 refunds are skipped; add them by hand if needed');
    expect(box.textContent).not.toContain('unreadable');
  });

  it('previews, auto-maps people by name, and imports each expense once with an sw_ id', async () => {
    createExpense.mockResolvedValue({});
    const { input, onImported } = mount();
    await userEvent.upload(input, file(csv));
    expect(await screen.findByText('2 expenses found; 1 rows will be skipped before import.')).toBeTruthy();
    await userEvent.click(screen.getByText('Import expenses'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Import finished: 2 added, 0 duplicates, 1 skipped, 0 failed.'));
    expect(createExpense).toHaveBeenCalledTimes(2);
    for (const call of createExpense.mock.calls) {
      expect(call[1]).toBe('g1');
      expect((call[2] as { expenseId: string }).expenseId).toMatch(/^sw_/);
    }
    expect(onImported).toHaveBeenCalled();
  });

  it('counts a CONFLICT as a duplicate (re-import) and other errors as failed', async () => {
    createExpense.mockRejectedValueOnce({ code: 'CONFLICT' }).mockRejectedValueOnce(new Error('network'));
    const { input, onImported } = mount();
    await userEvent.upload(input, file(csv));
    await userEvent.click(await screen.findByText('Import expenses'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Import finished: 0 added, 1 duplicates, 1 skipped, 1 failed.'));
    expect(onImported).not.toHaveBeenCalled();
  });

  it('skips rows whose people are not mapped instead of guessing', async () => {
    createExpense.mockResolvedValue({});
    const { input } = mount();
    await userEvent.upload(input, file(csv));
    const selects = await screen.findAllByRole('combobox');
    await userEvent.selectOptions(selects[1], ''); // unmap Bob
    await userEvent.click(screen.getByText('Import expenses'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('0 added'));
    expect(createExpense).not.toHaveBeenCalled();
  });

  it('shows repeated identical purchases distinctly and imports each under its own id', async () => {
    createExpense.mockResolvedValue({});
    const coffee = '10/12/2026,Coffee,Food & drink,10.00,USD,5.00,-5.00';
    const { input } = mount();
    await userEvent.upload(input, file(['Date,Description,Category,Cost,Currency,Alice,Bob', coffee, coffee].join('\n')));
    const box = await screen.findByTestId('import-summary');
    expect(box.textContent).toContain('2 will be imported');
    expect(box.textContent).toContain('1 repeat an earlier identical row and are imported as separate purchases');
    await userEvent.click(screen.getByText('Import expenses'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Import finished: 2 added, 0 duplicates, 0 skipped, 0 failed.'));
    const ids = createExpense.mock.calls.map((c) => (c[2] as { expenseId: string }).expenseId);
    expect(new Set(ids).size).toBe(2);
  });
});
