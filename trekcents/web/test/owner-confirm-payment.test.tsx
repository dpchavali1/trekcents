// An owner can confirm a payment for a receiver who hasn't answered in two days (v2ConfirmPaymentAsOwner), with a second click.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OWNER_CONFIRM_AFTER_MS } from '../../src/domain/membershipCommands';
import { clearStores } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import { Requests } from '../src/routes/Requests';

const ok = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
const payment = (more: object = {}) => ({
  requestId: 'req1', groupId: 'g1', kind: 'EXPENSE_CREATE', subjectId: 'p1', requestedBy: 'u2', status: 'pending',
  createdAt: Date.now() - OWNER_CONFIRM_AFTER_MS - 1000, expiresAt: Date.now() + 1e9, resolvedAt: null, votes: [{ uid: 'u3', vote: null }],
  payload: { review: { payment: { senderName: 'Bala', receiverName: 'Chitra', senderParticipantId: 'pB', receiverParticipantId: 'pC',
    expenseDate: '2026-11-01', amountMinor: 50000, currencyCode: 'INR' } } },
  ...more,
});
let calls: { name: string; body: any }[] = [];
const show = (req: object, isOwner = true) => {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const name = String(url).split('/').pop()!;
    calls.push({ name, body: init?.body ? JSON.parse(String(init.body)) : null });
    return name === 'v2ConfirmPaymentAsOwner' ? ok({ ...req, status: 'approved' }) : ok({ approvalRequired: false, requests: [req] });
  }));
  render(<Requests groupId="g1" uid="u1" myParticipantId="pA" currency="INR" nameOf={(x) => x} isOwner={isOwner} onChanged={() => {}} />);
};
beforeEach(() => { setLanguage('en'); clearStores(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('owner confirms a payment for its receiver', () => {
  it('asks once more, then confirms through v2ConfirmPaymentAsOwner', async () => {
    show(payment());
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm for Chitra' }));
    expect(calls.some((c) => c.name === 'v2ConfirmPaymentAsOwner')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, confirm' }));
    expect(await screen.findByText('Confirmed for Chitra.')).toBeTruthy();
    expect(calls.find((c) => c.name === 'v2ConfirmPaymentAsOwner')?.body.requestId).toBe('req1');
  });

  it('offers nothing to a non-owner, for a fresh payment, or for the owner\'s own payment', async () => {
    for (const [req, owner] of [[payment(), false], [payment({ createdAt: Date.now() - 1000 })], [payment({ requestedBy: 'u1' })],
      [payment({ payload: { review: { payment: { ...payment().payload.review.payment, senderParticipantId: 'pA' } } } })]] as [object, boolean?][]) {
      show(req, owner ?? true);
      await screen.findByText(/Confirm payment: Bala paid Chitra/);
      expect(screen.queryByRole('button', { name: 'Confirm for Chitra' })).toBeNull();
      cleanup();
    }
  });
});
