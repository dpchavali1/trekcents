// Shared request parsers (spec 8.3): the app and functions reject the same inputs.
import {
  ValidationError,
  nextEffectiveFrom,
  parseAddParticipant,
  parseCreateInvite,
  parseRedeemLegacyCode,
  parseUpdateParticipant,
} from '../../src/domain/groupCommands';
import { parseRenameGroup } from '../../src/domain/membershipCommands';

const add = {
  operationId: 'op1',
  groupId: 'g1',
  participantId: 'p1',
  displayName: ' Priya ',
  joiningPolicy: 'PROSPECTIVE',
  effectiveFromDate: '2026-11-04',
};

const fieldOf = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    if (e instanceof ValidationError) return e.field;
  }
  return null;
};

test('trims names and rejects unknown fields, bad ids and bad dates', () => {
  expect(parseAddParticipant(add).displayName).toBe('Priya');
  expect(fieldOf(() => parseAddParticipant({ ...add, isAdmin: true }))).toBe('request.isAdmin');
  expect(fieldOf(() => parseAddParticipant({ ...add, participantId: 'a/b' }))).toBe('participantId');
  expect(fieldOf(() => parseAddParticipant({ ...add, effectiveFromDate: '04/11/2026' }))).toBe('effectiveFromDate');
  expect(fieldOf(() => parseAddParticipant({ ...add, joiningPolicy: 'ALWAYS' }))).toBe('joiningPolicy');
  expect(fieldOf(() => parseAddParticipant(null))).toBe('request');
});

test('an update must change something and carry a revision', () => {
  const base = { operationId: 'op', groupId: 'g', participantId: 'p', expectedRevision: 3 };
  expect(fieldOf(() => parseUpdateParticipant(base))).toBe('request');
  expect(fieldOf(() => parseUpdateParticipant({ ...base, expectedRevision: 0, displayName: 'x' }))).toBe(
    'expectedRevision',
  );
  expect(parseUpdateParticipant({ ...base, joiningPolicy: 'RETROACTIVE' }).joiningPolicy).toBe('RETROACTIVE');
});

test('invites default to editor, 10 uses, 7 days, and can never grant owner', () => {
  expect(parseCreateInvite({ groupId: 'g' })).toEqual({ groupId: 'g', role: 'editor', maxUses: 10, ttlHours: 168 });
  expect(fieldOf(() => parseCreateInvite({ groupId: 'g', role: 'owner' }))).toBe('role');
  expect(fieldOf(() => parseCreateInvite({ groupId: 'g', maxUses: 51 }))).toBe('maxUses');
});

test('legacy codes need confirmation and are normalised', () => {
  expect(parseRedeemLegacyCode({ code: ' ab12cd34 ', confirmed: true })).toEqual({ code: 'AB12CD34' });
  expect(fieldOf(() => parseRedeemLegacyCode({ code: 'AB12CD34', confirmed: 'yes' }))).toBe('confirmed');
});

test('join dates: retroactive uses the trip start; prospective cannot precede it', () => {
  expect(nextEffectiveFrom('RETROACTIVE', '2026-11-09', '2026-11-01')).toBe('2026-11-01');
  expect(nextEffectiveFrom('PROSPECTIVE', '2026-11-01', '2026-11-01')).toBe('2026-11-01');
  expect(nextEffectiveFrom('PROSPECTIVE', '2026-10-31', '2026-11-01')).toBeNull();
});

test('rename group: trims, bounds the name to 1..60 and rejects unknown fields', () => {
  expect(parseRenameGroup({ groupId: 'g1', name: '  Goa 2026 ' })).toEqual({ groupId: 'g1', name: 'Goa 2026' });
  expect(parseRenameGroup({ groupId: 'g1', name: 'x'.repeat(60) }).name).toHaveLength(60);
  for (const name of ['', '   ', 'x'.repeat(61), 5, undefined]) expect(() => parseRenameGroup({ groupId: 'g1', name })).toThrow(ValidationError);
  expect(() => parseRenameGroup({ groupId: 'g1', name: 'ok', extra: 1 })).toThrow(ValidationError);
});
