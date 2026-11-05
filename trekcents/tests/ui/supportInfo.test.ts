import { SUPPORT_FIELDS, buildSupportInfo, featureConfigHash, truncatedUid, type SupportInfoInput } from '../../src/features/settings/supportInfo';

const base: SupportInfoInput = {
  appVersion: '1.0.0', buildNumber: '1', platform: 'android', apiEnv: 'production', schemaVersion: 17, groupCount: 3,
  pendingOps: 2, lastSyncAt: Date.UTC(2026, 9, 17, 12, 0, 0), lastSyncResult: 'ok', pushRegistered: true,
  featureHash: featureConfigHash({ a: true, b: false }), uid: 'uid-abcdef123456',
};

test('support info emits only the allowlisted fields, in order', () => {
  const lines = buildSupportInfo(base).split('\n');
  expect(lines[0]).toBe('MoniSplit support info');
  expect(lines.slice(1).map((l) => l.split(': ')[0])).toEqual([...SUPPORT_FIELDS]);
  expect(lines).toContain('Groups: 3');
  expect(lines).toContain('Last sync: 2026-10-17T12:00:00.000Z');
  expect(lines).toContain('Account: uid-ab…');
});

test('extra properties and hostile string values never reach the output', () => {
  const secrets = ['PRIVATE DINNER', 'Priya Sharma', 'priya@example.com', 'INVITE-TOKEN-9', 'receipt text 4521.90', 'uid-abcdef123456'];
  const hostile = {
    ...base,
    description: secrets[0], displayName: secrets[1], email: secrets[2], inviteToken: secrets[3], receiptText: secrets[4], amountMinor: 452190,
  } as SupportInfoInput;
  const out = buildSupportInfo(hostile);
  for (const s of secrets) expect(out).not.toContain(s);
  expect(out).not.toContain('452190');
  expect(out.split('\n')).toHaveLength(1 + SUPPORT_FIELDS.length);
  // Free-text slots are stripped to a safe charset and length, so a name or email put there is not echoed.
  const stuffed = buildSupportInfo({ ...base, appVersion: 'Priya Sharma priya@example.com', apiEnv: 'x'.repeat(500), platform: 'a\nAmount: 5' });
  expect(stuffed).not.toContain('priya@example.com');
  expect(stuffed).not.toContain('Priya Sharma');
  expect(stuffed).not.toMatch(/^Amount:/m);
  expect(stuffed.split('\n')).toHaveLength(1 + SUPPORT_FIELDS.length);
});

test('bad numbers and missing values degrade to fixed words, and the uid is truncated', () => {
  const out = buildSupportInfo({ ...base, groupCount: -1, pendingOps: 1.5, lastSyncAt: null, lastSyncResult: null, uid: null });
  expect(out).toContain('Groups: unknown');
  expect(out).toContain('Pending changes: unknown');
  expect(out).toContain('Last sync: never');
  expect(out).toContain('Last sync result: none yet');
  expect(out).toContain('Account: none');
  expect(truncatedUid('abcdefghij')).toBe('abcdef…');
  for (const r of ['pending', 'offline', 'failed'] as const) expect(buildSupportInfo({ ...base, lastSyncResult: r })).toContain(`Last sync result: ${r}`);
  expect(buildSupportInfo({ ...base, lastSyncResult: 'Priya' as never })).toContain('Last sync result: none yet');
});

test('feature hash is stable, order-independent and differs when a flag flips', () => {
  expect(featureConfigHash({ a: true, b: false })).toBe(featureConfigHash({ b: false, a: true }));
  expect(featureConfigHash({ a: true, b: false })).not.toBe(featureConfigHash({ a: true, b: true }));
});
