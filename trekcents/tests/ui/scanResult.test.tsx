// "Scan bill" result: a printed total that adds up is the bill total; an amount the reader had to guess (no
// total line, or a total its subtotal and charges do not reach) is shown as a possible amount to check.
import { render, screen } from '@testing-library/react-native';
import React from 'react';
import { ScanResult } from '../../src/features/expenses/ScanResult';
import { billFromLines } from '../../src/features/expenses/useBillTotal';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../../src/share/ocrNative', () => ({ nativeTextRecognizer: null }));

describe('billFromLines', () => {
  it('a printed total that adds up is not a guess', () => {
    expect(billFromLines(['CAFE', 'Subtotal 10.00', 'Tax 1.00', 'Total 11.00'], 'USD', true)).toEqual({ minor: 1100, guessed: false });
  });
  it('an amount found without a total line is a guess, and only when scanning', () => {
    expect(billFromLines(['Paid to Cafe', '$12.50'], 'USD', true)).toEqual({ minor: 1250, guessed: true });
    expect(billFromLines(['Paid to Cafe', '$12.50'], 'USD', false)).toEqual({ minor: null, guessed: false });
  });
  it('a total its parts do not reach is a guess', () => {
    expect(billFromLines(['CAFE', 'Subtotal 100.00', 'Tax 10.00', 'Total 11.00'], 'USD', true)).toEqual({ minor: 1100, guessed: true });
  });
  it('nothing read is no amount', () => {
    expect(billFromLines([], 'USD', true)).toEqual({ minor: null, guessed: false });
  });
});

const check = (minor: number | null, guessed: boolean) => ({ checking: false, minor, guessed, onKeep: () => {} });

test('a confirmed total is labelled as the bill total', async () => {
  await render(<ScanResult check={check(1100, false)} currency="USD" onChoose={() => {}} />);
  expect(screen.getByText(/^Bill total: .*11\.00/)).toBeTruthy();
  expect(screen.queryByText(/Possible amount/)).toBeNull();
});

test('a guessed amount is labelled as possible, with a prompt to check it', async () => {
  await render(<ScanResult check={check(1250, true)} currency="USD" onChoose={() => {}} />);
  expect(screen.getByText(/^Possible amount: .*12\.50.*check it against the bill/)).toBeTruthy();
  expect(screen.queryByText(/Bill total/)).toBeNull();
  expect(screen.getByTestId('scan-use-attach')).toBeTruthy();
});
