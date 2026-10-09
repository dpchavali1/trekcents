import { diagnosticCode, reportDiagnostic } from '../../src/data/diagnostics';

test('AT-045: diagnostic output excludes personal/financial payloads, tokens and URLs', () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  try {
    const secrets = {
      description: 'PRIVATE DINNER', displayName: 'PRIVATE PERSON', amountMinor: 123456789,
      receiptUrl: 'https://storage.example/receipt?signature=PRIVATE',
      inviteCode: 'PRIVATE-INVITE', token: 'PRIVATE-AUTH', uid: 'PRIVATE-UID', groupId: 'PRIVATE-GROUP',
    };
    for (const code of ['functions/unavailable', 'ACCESS_REVOKED', secrets.receiptUrl, secrets.token]) {
      reportDiagnostic('sync_failed', Object.assign(new Error(JSON.stringify(secrets)), { code, details: secrets }));
    }
    reportDiagnostic('receipt_cleanup_failed', secrets);
    reportDiagnostic('listener_failed', { code: 'permission-denied', path: secrets.groupId });
    expect(warn.mock.calls).toEqual([
      ['[trekcents]', 'sync_failed', 'unavailable'],
      ['[trekcents]', 'sync_failed', 'ACCESS_REVOKED'],
      ['[trekcents]', 'sync_failed', 'unknown'],
      ['[trekcents]', 'sync_failed', 'unknown'],
      ['[trekcents]', 'receipt_cleanup_failed', 'unknown'],
      ['[trekcents]', 'listener_failed', 'permission-denied'],
    ]);
    const output = JSON.stringify(warn.mock.calls);
    for (const value of Object.values(secrets)) expect(output).not.toContain(String(value));
  } finally { warn.mockRestore(); }
});

test('AT-045: unknown, cyclic and hostile error objects cannot expose details or break reporting', () => {
  const cyclic: { code: string; details?: unknown } = { code: 'functions/PRIVATE_TOKEN' }; cyclic.details = cyclic;
  expect(diagnosticCode(cyclic)).toBe('unknown');
  expect(diagnosticCode({ get code() { throw new Error('PRIVATE'); } })).toBe('unknown');
  for (const value of [null, undefined, 'PRIVATE', 123, new Error('PRIVATE')]) expect(diagnosticCode(value)).toBe('unknown');
  expect(diagnosticCode({ code: 'auth/network-request-failed' })).toBe('network-request-failed');
});
