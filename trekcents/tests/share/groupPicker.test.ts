import { buildPickerModel, type PickerCard } from '../../src/share/groupPickerModel';

const card = (groupId: string, over: Partial<PickerCard> = {}): PickerCard => ({ groupId, name: groupId, role: 'owner', revoked: false, archived: false, ...over });

describe('share group picker model', () => {
  test('puts the recently used group first, keeping the rest in order', () => {
    const m = buildPickerModel([card('a'), card('b'), card('c')], 'c');
    expect(m.active.map((c) => c.groupId)).toEqual(['c', 'a', 'b']);
  });
  test('an unknown recent group changes nothing', () => {
    expect(buildPickerModel([card('a'), card('b')], 'zzz').active.map((c) => c.groupId)).toEqual(['a', 'b']);
  });
  test('archived groups are separated; viewers are disabled; revoked never appear', () => {
    const m = buildPickerModel(
      [card('a'), card('old', { archived: true }), card('v', { role: 'viewer' }), card('gone', { revoked: true }), card('gv', { role: 'viewer', revoked: true })],
      null,
    );
    expect(m.active.map((c) => c.groupId)).toEqual(['a']);
    expect(m.archived.map((c) => c.groupId)).toEqual(['old']);
    expect(m.viewOnly.map((c) => c.groupId)).toEqual(['v']);
  });
  test('an archived group is never promoted by being recent', () => {
    const m = buildPickerModel([card('a'), card('old', { archived: true })], 'old');
    expect(m.active.map((c) => c.groupId)).toEqual(['a']);
  });
  test('exactly one writable group is preselected; viewers do not count', () => {
    expect(buildPickerModel([card('a'), card('v', { role: 'viewer' })], null).onlyWritableId).toBe('a');
    expect(buildPickerModel([card('a'), card('b')], null).onlyWritableId).toBeNull();
    const none = buildPickerModel([card('v', { role: 'viewer' })], null);
    expect(none.writableCount).toBe(0);
    expect(none.onlyWritableId).toBeNull();
  });
});
