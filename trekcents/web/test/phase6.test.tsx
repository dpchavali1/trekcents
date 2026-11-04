// Redesign batch C: the add/edit expense sheet.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setRemoteOff } from '../../src/config/features';
import { SessionProvider } from '../src/auth/session';
import { clearStores } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';

vi.mock('../src/receipts/process', async (orig) => ({
  ...(await orig<typeof import('../src/receipts/process')>()),
  processReceipt: vi.fn(async () => ({ blob: new Blob(['x'], { type: 'image/jpeg' }), sha256: 'b'.repeat(64), byteSize: 2048 })),
}));

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { data });
const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' };
const person = (id: string, claimedByUid?: string) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid, revision: 1 });
const lunch = { expenseId: 'e1', description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'INR', originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1, categoryId: 'food', revision: 1 };
const feed = { items: [{ seq: 1, entityType: 'group', doc: grp }, { seq: 2, entityType: 'participant', doc: person('a', 'u1') }, { seq: 3, entityType: 'participant', doc: person('b') }, { seq: 10, entityType: 'expense', doc: lunch }], nextSeq: 20, hasMore: false };

function mockApi() {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/me/groups') return ok([{ groupId: 'g1', role: 'owner', revoked: false, members: 2 }]);
    if (url.includes('/changes')) return ok(feed);
    if (/\/v1\/call\/v2ListInvites/.test(url)) return ok([]);
    if (/\/v1\/call\/v2(ListMembers|ListRequests)/.test(url)) return json(403, { error: { details: {} } });
    return ok({ revision: 1 });
  }));
}
const openDialog = async () => {
  window.location.hash = '#overview';
  render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>);
  await screen.findByText('Goa');
  const opener = await screen.findByRole('button', { name: 'Add expense' });
  await userEvent.click(opener);
  return { opener, dialog: await screen.findByRole('dialog') };
};
beforeEach(() => { setLanguage('en'); clearStores(); mockApi(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); setRemoteOff([]); });

describe('expense sheet: required and invalid states', () => {
  it('marks Description, Amount and Paid by as required with a visible hint', async () => {
    const { dialog } = await openDialog();
    for (const name of ['Description', 'Amount', 'Paid by']) {
      const input = within(dialog).getByLabelText(name);
      expect(input).toHaveAttribute('aria-required', 'true');
      const field = input.closest('.field')!;
      expect(field.querySelector('.req')).toHaveAttribute('aria-hidden', 'true');
      expect(field).toHaveTextContent('(required)');
    }
    expect(within(dialog).getByLabelText('Date')).not.toHaveAttribute('aria-required');
  });

  it('a failed save lists the problems, focuses the summary and flags each field', async () => {
    const { dialog } = await openDialog();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    const summary = await within(dialog).findByRole('alert');
    await waitFor(() => expect(summary).toHaveFocus());
    const description = within(dialog).getByLabelText('Description');
    expect(description).toHaveAttribute('aria-invalid', 'true');
    expect(description.closest('.field')).toHaveClass('invalid');
    const err = document.getElementById(description.getAttribute('aria-describedby')!)!;
    expect(err).toHaveTextContent('Say what it was for');
    expect(within(dialog).getByLabelText('Amount')).toHaveAttribute('aria-invalid', 'true');
    // Choosing the item in the summary moves focus to its field.
    await userEvent.click(within(summary).getByRole('button', { name: /Say what it was for/ }));
    await waitFor(() => expect(description).toHaveFocus());
  });

  it('clears a field error as soon as that field is edited', async () => {
    const { dialog } = await openDialog();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await within(dialog).findByRole('alert');
    await userEvent.type(within(dialog).getByLabelText('Description'), 'Tea');
    expect(within(dialog).getByLabelText('Description')).not.toHaveAttribute('aria-invalid');
    expect(within(dialog).getByLabelText('Amount')).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('expense sheet: layout', () => {
  it('keeps Save and Cancel in a sticky bar, and Delete is a danger button when editing', async () => {
    const { dialog } = await openDialog();
    const bar = dialog.querySelector('.sticky-actions')!;
    expect(within(bar as HTMLElement).getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(within(bar as HTMLElement).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Delete expense' })).toBeNull();
    cleanup();
    window.location.hash = '#expenses';
    render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Lunch' }));
    const edit = await screen.findByRole('dialog');
    const del = within(edit).getByRole('button', { name: 'Delete expense' });
    expect(del).toHaveClass('btn', 'secondary', 'danger');
    expect(edit.querySelector('.sticky-actions')).not.toContainElement(del);
  });

  it('folds Date, Category and the receipt photo into More options', async () => {
    const { dialog } = await openDialog();
    const more = dialog.querySelector('details.more-options') as HTMLDetailsElement;
    expect(more.open).toBe(false);
    expect(more).toContainElement(within(dialog).getByLabelText('Date'));
    expect(more).toContainElement(within(dialog).getByLabelText('Category'));
    expect(more).toContainElement(within(dialog).getByLabelText('Add or replace photo'));
    expect(more).not.toContainElement(within(dialog).getByLabelText("Description"));
    expect(more).not.toContainElement(within(dialog).getByLabelText('Amount'));
    await userEvent.click(within(dialog).getByText('More options'));
    expect(more.open).toBe(true);
  });

  it('opens More options by itself when the date is the problem', async () => {
    const { dialog } = await openDialog();
    fireEvent.change(within(dialog).getByLabelText('Date'), { target: { value: '' } });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await within(dialog).findByRole('alert');
    expect((dialog.querySelector('details.more-options') as HTMLDetailsElement).open).toBe(true);
    expect(within(dialog).getByLabelText('Date')).toHaveAttribute('aria-invalid', 'true');
  });

  it('explains what the split means in words', async () => {
    setRemoteOff(['advancedSplits']); // the equal-split checkbox is the advancedSplits-off sheet
    const { dialog } = await openDialog();
    expect(dialog).toHaveTextContent('Everyone who has joined by the date shares this equally.');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Everyone sharing on this date' }));
    expect(dialog).toHaveTextContent('Only the people you tick share this equally.');
  });
});

describe('expense sheet: receipt photo', () => {
  it('wraps a focusable file input in a drop label, then shows the chosen photo and removes it', async () => {
    const { dialog } = await openDialog();
    const input = within(dialog).getByLabelText('Add or replace photo') as HTMLInputElement;
    expect(input.closest('label')).toHaveClass('file-drop');
    expect(input).not.toHaveAttribute('hidden');
    expect(input).toHaveAttribute('aria-describedby');
    expect(dialog).toHaveTextContent('The photo uploads after you save.');
    await userEvent.upload(input, new File([new Uint8Array(10)], 'r.png', { type: 'image/png' }));
    expect(await within(dialog).findByText('Photo ready: r.png')).toBeInTheDocument();
    expect(dialog).toHaveTextContent('2 KB');
    expect((dialog.querySelector('details.more-options') as HTMLDetailsElement).open).toBe(true);
    // The photo could not be read on this device (no OCR in jsdom), and the dialog says so.
    expect(await within(dialog).findByText("Couldn't read a total from the photo.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove photo' }));
    expect(within(dialog).queryByText('Photo ready: r.png')).toBeNull();
  });
});

describe('expense sheet: focus', () => {
  it('traps focus, and returns it to the opener when cancelled', async () => {
    const { opener, dialog } = await openDialog();
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'expense-title');
    expect(dialog.contains(document.activeElement)).toBe(true);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });
  it('Escape closes it and focus returns', async () => {
    const { opener } = await openDialog();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });
});
