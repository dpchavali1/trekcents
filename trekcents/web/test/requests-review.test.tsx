// Finding 6: the approval screen shows the proposed values, not just the saved expense.
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearStores } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import { Requests } from '../src/routes/Requests';

const ok = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
const snap = (more: object = {}) => ({ description: 'Lunch', amountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'INR', originalCurrencyExponent: 2, rate: '1', payerParticipantId: 'a', expenseDate: '2026-02-01', splitMode: 'AUTO_ELIGIBLE', splitIds: ['a', 'b'], receiptId: null, ...more });
const base = { requestId: 'req1', groupId: 'g1', subjectId: 'e1', requestedBy: 'u2', status: 'pending', createdAt: 1, expiresAt: 9999999999999, votes: [{ uid: 'u1', vote: null }, { uid: 'u2', vote: 'approve' }] };
const names = { a: 'Asha', b: 'Bala' };
const show = (req: object) => {
  vi.stubGlobal('fetch', vi.fn(async () => ok({ approvalRequired: true, requests: [{ ...base, ...req }] })));
  render(<Requests groupId="g1" uid="u1" currency="INR" nameOf={(x) => x} isOwner={false} onChanged={() => {}} />);
};
beforeEach(() => { setLanguage('en'); clearStores(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('approval review', () => {
  it('shows the complete proposed values for a restored expense', async () => {
    show({ kind: 'EXPENSE_RESTORE', payload: { summary: { description: 'Lunch', amountMinor: 1000, expenseDate: '2026-02-01' },
      review: { before: null, after: snap(), names, effects: [{ participantId: 'b', shareDeltaMinor: 500, balanceDeltaMinor: -500 }] } } });
    const text = (await screen.findByRole('list', { name: 'Waiting for your vote' })).textContent!;
    for (const part of ['Description: Lunch', 'Amount: ₹10.00', 'Paid by: Asha', 'Date: 2026-02-01', 'Split: Asha, Bala', 'balance −₹5.00']) expect(text).toContain(part);
  });
  it('shows before and after for every changed field and each person\'s effect', async () => {
    show({ kind: 'EXPENSE_UPDATE', payload: { summary: { description: 'Lunch', amountMinor: 1000, expenseDate: '2026-02-01' }, review: {
      before: snap(), after: snap({ description: 'Large changed bill', amountMinor: 100000, originalAmountMinor: 100000, originalCurrencyCode: 'USD', rate: '83', payerParticipantId: 'b', expenseDate: '2026-02-02', splitIds: ['b'], receiptId: 'r9' }),
      names, effects: [{ participantId: 'a', shareDeltaMinor: -500, balanceDeltaMinor: -99500 }, { participantId: 'b', shareDeltaMinor: 99500, balanceDeltaMinor: 99500 }] } } });
    const text = (await screen.findByRole('list', { name: 'Waiting for your vote' })).textContent!;
    for (const part of ['Large changed bill', '1,000.00', 'Paid by: Asha → Bala', '2026-02-01 → 2026-02-02', 'Split: Asha, Bala → Bala', 'Rate', 'Receipt: none → new photo', 'Asha', '−₹995.00', '+₹995.00']) expect(text, part).toContain(part);
  });
  it('shows what a participant change does to each person', async () => {
    show({ kind: 'PARTICIPANT_CHANGE', payload: { summary: { description: 'Bala', changed: 1 }, review: { names, effects: [{ participantId: 'b', shareDeltaMinor: -10000, balanceDeltaMinor: 10000 }] } } });
    const list = await screen.findByRole('list', { name: 'Waiting for your vote' });
    expect(within(list).getByText(/Bala: share −₹100.00, balance \+₹100.00/)).toBeTruthy();
  });
  it('names the successor of an ownership transfer', async () => {
    show({ kind: 'OWNER_TRANSFER', subjectId: 'u9', payload: { successorUid: 'u9', successorName: 'Bala' } });
    expect(await screen.findByText(/Make Bala the owner/)).toBeTruthy();
  });
});
