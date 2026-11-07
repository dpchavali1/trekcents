import { makeApp } from './testApp';
import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';
import { GroupScreen } from '../../src/features/groups/GroupScreen';

// The photo sheet hands back a picked bill at once, and the scan reads INR 42.00 from it.
jest.mock('../../src/features/expenses/PhotoSheet', () => {
  const { Pressable: MockPressable, Text: MockText } = require('react-native');
  return {
    PhotoSheet: ({ visible, onAttached }: { visible: boolean; onAttached: (r: unknown, uri: string) => void }) =>
      visible ? (
        <MockPressable testID="mock-pick" onPress={() => onAttached({ receiptId: 'r1', localUri: 'file:///doc/receipts/r1.jpg', sha256: 'x', byteSize: 10 }, 'file:///pick.jpg')}>
          <MockText>pick</MockText>
        </MockPressable>
      ) : null,
  };
});
jest.mock('../../src/features/expenses/useBillTotal', () => ({
  ...jest.requireActual('../../src/features/expenses/useBillTotal'),
  useBillTotal: (uri: string | undefined, _currency: string, scan?: boolean) =>
    scan && uri ? { checking: false, minor: 4200, guessed: false, onKeep: () => undefined } : undefined,
}));

test('a scan used in a discarded draft is not counted for the next, typed expense', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  const h = await makeApp();
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('open-entry'));
  await user.press(screen.getByTestId('entry-scan'));
  await user.press(screen.getByTestId('mock-pick'));
  await user.press(screen.getByTestId('scan-use-only'));
  expect(screen.getByLabelText('Amount (INR)')).toHaveDisplayValue('42.00');
  // Closing keeps the draft; discarding it from the reopened card is what drops the scan.
  await user.press(screen.getByTestId('entry-sheet-close'));
  await user.press(screen.getByTestId('open-entry'));
  await user.press(screen.getByTestId('entry-draft-discard'));
  await user.press(screen.getByTestId('discard-entry-yes'));

  // Same amount and currency, typed by hand: still not a scan.
  await user.press(screen.getByTestId('open-entry'));
  await user.type(screen.getByLabelText('Amount (INR)'), '42.00');
  await user.type(screen.getByLabelText('What was it for?'), 'Dinner');
  await user.press(screen.getByRole('button', { name: 'A' }));
  await user.press(screen.getByRole('button', { name: 'Add expense' }));
  expect(await screen.findByText(/Saved on this phone/)).toBeOnTheScreen();
  const logged = warn.mock.calls.map((c) => c.join(' ')).join('\n');
  expect(logged).toMatch(/scan_discarded|scan_kept/);
  expect(logged).not.toMatch(/scan_added_expense/);
  warn.mockRestore();
});
