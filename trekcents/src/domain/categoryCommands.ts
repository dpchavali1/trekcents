// Shared strict request parsing for trip-scoped categories and remembered phrases.
import { normalize, BUILT_IN_CATEGORIES, MAX_CUSTOM_CATEGORIES, SETTLEMENT_CATEGORY, type Category } from './categories';
import { id, int, record, text, ValidationError } from './groupCommands';

export const CATEGORY_LABEL_MAX = 40;
export const CATEGORY_PHRASE_MAX = 100;
export function categoryLabelTaken(label: string, categories: readonly Category[], exceptId?: string): boolean {
  return categories.some((c) => c.categoryId !== exceptId && !c.archived && normalize(c.label) === normalize(label));
}
export function checkNewCategory(label: string, categories: readonly Category[], exceptId?: string): void {
  if (!normalize(label) || label.trim().length > CATEGORY_LABEL_MAX) throw new Error(`Enter a category name of 1–${CATEGORY_LABEL_MAX} characters.`);
  if (categoryLabelTaken(label, categories, exceptId)) throw new Error('A category with that name already exists. Choose it or use another name.');
  if (!exceptId && categories.filter((c) => !c.isBuiltIn && !c.archived).length >= MAX_CUSTOM_CATEGORIES) throw new Error(`A group can have at most ${MAX_CUSTOM_CATEGORIES} custom categories. Archive one first.`);
}
const base = (r: Record<string, unknown>) => ({ operationId: id(r, 'operationId'), groupId: id(r, 'groupId') });
// System ids carry meaning (`settlement` marks a repayment), so a custom category may never take one.
export const isReservedCategoryId = (value: string) => value === SETTLEMENT_CATEGORY || BUILT_IN_CATEGORIES.some((c) => c.id === value);
function customId(r: Record<string, unknown>) {
  const value = id(r, 'categoryId');
  if (isReservedCategoryId(value)) throw new ValidationError('categoryId');
  return value;
}
export function parseCreateCategory(v: unknown) {
  const r = record(v, ['operationId', 'groupId', 'categoryId', 'label']);
  const label = text(r, 'label', CATEGORY_LABEL_MAX);
  if (!normalize(label)) throw new ValidationError('label');
  return { ...base(r), categoryId: customId(r), label };
}
export function parseUpdateCategory(v: unknown): { operationId: string; groupId: string; categoryId: string; expectedRevision: number; label?: string; archive?: true } {
  const r = record(v, ['operationId', 'groupId', 'categoryId', 'label', 'archive', 'expectedRevision']);
  if ((r.label === undefined) === (r.archive === undefined)) throw new ValidationError('label/archive');
  if (r.archive !== undefined && r.archive !== true) throw new ValidationError('archive');
  const label = r.label === undefined ? undefined : text(r, 'label', CATEGORY_LABEL_MAX);
  if (label !== undefined && !normalize(label)) throw new ValidationError('label');
  return { ...base(r), categoryId: customId(r), expectedRevision: int(r, 'expectedRevision', 1, Number.MAX_SAFE_INTEGER), ...(label !== undefined ? { label } : { archive: true as const }) };
}
export function parseCategoryOverride(v: unknown): { operationId: string; groupId: string; overrideId: string; phrase: string; expectedRevision: number; categoryId?: string | null; clear?: true } {
  const r = record(v, ['operationId', 'groupId', 'overrideId', 'phrase', 'categoryId', 'clear', 'expectedRevision']);
  const phrase = normalize(text(r, 'phrase', CATEGORY_PHRASE_MAX));
  if (!phrase || phrase.length > CATEGORY_PHRASE_MAX) throw new ValidationError('phrase');
  if (r.clear !== undefined && r.clear !== true) throw new ValidationError('clear');
  if (r.clear === true && r.categoryId !== undefined) throw new ValidationError('categoryId');
  if (r.clear !== true && r.categoryId !== null && typeof r.categoryId !== 'string') throw new ValidationError('categoryId');
  return { ...base(r), overrideId: id(r, 'overrideId'), phrase, expectedRevision: int(r, 'expectedRevision', 0, Number.MAX_SAFE_INTEGER), ...(r.clear === true ? { clear: true as const } : { categoryId: r.categoryId === null ? null : id(r, 'categoryId') }) };
}
export type CategoryInput = Pick<ReturnType<typeof parseCreateCategory>, 'categoryId' | 'label'>;
export type CategoryPatch = Pick<ReturnType<typeof parseUpdateCategory>, 'categoryId' | 'label' | 'archive'>;
