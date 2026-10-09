import { parseCategoryOverride, parseCreateCategory, parseUpdateCategory } from '../../src/domain/categoryCommands';
import { ValidationError } from '../../src/domain/groupCommands';
const base = { operationId: 'op', groupId: 'g', categoryId: 'custom' };
test('category requests reject unknown fields, built-in mutation, punctuation-only names and ambiguous updates', () => {
  for (const r of [{ ...base, label: '!!!' }, { ...base, categoryId: 'other', label: 'Anything' }, { ...base, label: 'Good', uid: 'spoof' }, { ...base, label: 'x'.repeat(41) }]) expect(() => parseCreateCategory(r)).toThrow(ValidationError);
  for (const r of [{ ...base, expectedRevision: 1 }, { ...base, expectedRevision: 1, archive: false }, { ...base, expectedRevision: 1, archive: true, label: 'Name' }, { ...base, expectedRevision: 0, label: 'Name' }]) expect(() => parseUpdateCategory(r)).toThrow(ValidationError);
});
test('clearing an override differs from suppression; normalized phrases keep script marks', () => {
  const request = { operationId: 'op', groupId: 'g', overrideId: 'hash', phrase: '  PASSPORT Photos! ', expectedRevision: 0 };
  expect(parseCategoryOverride({ ...request, categoryId: null })).toMatchObject({ phrase: 'passport photos', categoryId: null });
  expect(parseCategoryOverride({ ...request, clear: true })).toMatchObject({ phrase: 'passport photos', clear: true });
  expect(parseCategoryOverride({ ...request, phrase: 'పూజ', categoryId: 'pooja' }).phrase).toBe('పూజ');
  for (const patch of [{ clear: false }, { clear: true, categoryId: null }, { phrase: '!!!', categoryId: null }, { categoryId: 'bad/id' }]) expect(() => parseCategoryOverride({ ...request, ...patch })).toThrow(ValidationError);
});
