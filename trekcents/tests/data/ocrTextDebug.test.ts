// Review finding 12: recognized OCR text is logged only when a developer opts in, and redacted even then.
import { debugOcrText, redactOcrText } from '../../src/data/diagnostics';

describe('redactOcrText', () => {
  test('masks long digit runs (accounts, UTRs, phones, cards) but keeps the last two digits', () => {
    expect(redactOcrText('UTR 412345678901')).toBe('UTR ••••••••••01');
    expect(redactOcrText('Call 9876543210')).toBe('Call ••••••••10');
    expect(redactOcrText('Card 4111 1111 1111 1234')).toBe('Card •••• •••• •••• ••34');
    expect(redactOcrText('Ref T2611031234567890')).toBe('Ref T••••••••••••••90');
  });
  test('masks UPI handles and emails', () => {
    expect(redactOcrText('Paid to asha.k@okhdfcbank')).toBe('Paid to [handle]');
    expect(redactOcrText('From someone@example.com.')).toBe('From [handle].');
  });
  test('masks handles OCR split around the @ (device fixture from tests/share/upiAmount.test.ts)', () => {
    expect(redactOcrText('vyapar.100000000001 @hdfcbank')).toBe('[handle]');
    expect(redactOcrText('To asha.k@ okaxis\nRef 1')).toBe('To [handle]\nRef 1');
    expect(redactOcrText('asha.k @ okaxis')).toBe('[handle]');
  });
  test('keeps what parser debugging needs: amounts, dates, short numbers, words', () => {
    const text = 'Total ₹1,23,456.00\nSubtotal 123456.78\nAmount 12,345\n2026-11-03 14:05\nTable 12 Qty 3\nXXXX1234\nKWD 12.345';
    expect(redactOcrText(text)).toBe(text);
  });
});

describe('debugOcrText', () => {
  let log: jest.SpyInstance;
  beforeEach(() => { log = jest.spyOn(console, 'log').mockImplementation(() => undefined); });
  afterEach(() => log.mockRestore());

  test('logs nothing unless explicitly enabled', () => {
    debugOcrText('UTR 412345678901');
    expect(log).not.toHaveBeenCalled();
  });
  test('when enabled, logs only the redacted text', () => {
    debugOcrText('Paid ₹500 to asha@okaxis UTR 412345678901', true);
    expect(log).toHaveBeenCalledTimes(1);
    const out = String(log.mock.calls[0][0]);
    expect(out).toContain('₹500');
    expect(out).not.toContain('asha@okaxis');
    expect(out).not.toContain('412345678901');
  });
});
