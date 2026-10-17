import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReceiptTotalCheck } from '../src/routes/ReceiptTotalCheck';

afterEach(cleanup);
const show = (p: Partial<Parameters<typeof ReceiptTotalCheck>[0]> = {}) => {
  const onUse = vi.fn(), onKeep = vi.fn();
  render(<ReceiptTotalCheck checking={false} billMinor={8420} typedMinor={4820} code="USD" canUse onUse={onUse} onKeep={onKeep} {...p} />);
  return { onUse, onKeep };
};

describe('ReceiptTotalCheck', () => {
  it('says the bill differs, flags swapped digits, and offers both choices', async () => {
    const { onUse, onKeep } = show();
    expect(screen.getByText(/The bill looks like .*84\.20.*you entered .*48\.20.*digits look swapped/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Use / }));
    expect(onUse).toHaveBeenCalledWith('84.20');
    await userEvent.click(screen.getByRole('button', { name: 'Keep mine' }));
    expect(onKeep).toHaveBeenCalled();
  });
  it('shows nothing when amounts match, nothing was found, or the amount is blank', () => {
    for (const p of [{ typedMinor: 8420 }, { billMinor: null }, { typedMinor: null }]) { const { container } = render(<ReceiptTotalCheck checking={false} billMinor={8420} typedMinor={4820} code="USD" canUse onUse={() => {}} onKeep={() => {}} {...p} />); expect(container).toBeEmptyDOMElement(); }
  });
  it('shows progress while checking, and no Use button for itemized expenses', () => {
    show({ checking: true });
    expect(screen.getByRole('status')).toHaveTextContent('Checking the bill');
    cleanup();
    show({ canUse: false, typedMinor: 1000 });
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
    expect(screen.getByRole('button', { name: 'Keep mine' })).toBeInTheDocument();
  });
});
