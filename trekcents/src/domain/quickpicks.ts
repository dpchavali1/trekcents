// "Or tap one" chips above the expense form (spec 4.4).
// Exactly four when collapsed: up to two recent descriptions, then the group's
// most-used categories, then curated defaults. Deterministic for a given input.
import { BUILT_IN_CATEGORIES, normalize, OTHER, type Category } from './categories';

export const VISIBLE_CHIPS = 4;
const MAX_RECENT = 2;

export interface QuickPick {
  label: string; // fills the description field
  categoryId: string; // fills the category
  kind: 'RECENT' | 'CATEGORY' | 'DEFAULT';
}

export interface QuickPickExpense {
  description: string;
  categoryId: string;
  // Larger = more recent (createdAt millis or local sequence).
  recency: number;
}

// Short description text for a category chip; custom categories use their label.
const CHIP_TEXT: Record<string, string> = {
  food: 'Food', travel: 'Travel', fuel: 'Petrol', stay: 'Hotel', groceries: 'Groceries',
  shopping: 'Shopping', entertainment: 'Tickets', medical: 'Medicine', pooja: 'Pooja',
  gifts: 'Gift', utilities: 'Bills', tips: 'Tip', work: 'Work', other: 'Other',
};

const DEFAULTS: readonly QuickPick[] = [
  { label: 'Dinner', categoryId: 'food', kind: 'DEFAULT' },
  { label: 'Petrol', categoryId: 'fuel', kind: 'DEFAULT' },
  { label: 'Travel', categoryId: 'travel', kind: 'DEFAULT' },
  { label: 'Hotel', categoryId: 'stay', kind: 'DEFAULT' },
];

const BUILT_IN_ORDER: readonly string[] = BUILT_IN_CATEGORIES.map((c) => c.id);
const order = (id: string) => {
  const i = BUILT_IN_ORDER.indexOf(id);
  return i < 0 ? BUILT_IN_ORDER.length - 1.5 : i; // custom categories sort just before Other
};

export interface QuickPickResult {
  visible: QuickPick[];
  // Category chips behind "More (n)"; `more.length` is n.
  more: QuickPick[];
}

export function quickPicks(expenses: readonly QuickPickExpense[], categories: readonly Category[]): QuickPickResult {
  const active = categories.filter((c) => !c.archived);
  const isActive = (id: string) => active.some((c) => c.categoryId === id);
  const labelOf = (id: string) => CHIP_TEXT[id] ?? active.find((c) => c.categoryId === id)?.label ?? id;

  const visible: QuickPick[] = [];
  const seenLabels = new Set<string>();
  const push = (p: QuickPick) => {
    const key = normalize(p.label);
    if (!key || seenLabels.has(key) || visible.length >= VISIBLE_CHIPS) return;
    seenLabels.add(key);
    visible.push(p);
  };

  // 1. Recent distinct descriptions, newest first (stable on ties).
  const recent = [...expenses]
    .filter((e) => normalize(e.description) && isActive(e.categoryId) && e.categoryId !== OTHER)
    .sort((a, b) => b.recency - a.recency || (a.description < b.description ? -1 : 1));
  for (const e of recent) {
    if (visible.length >= MAX_RECENT) break;
    push({ label: e.description.trim(), categoryId: e.categoryId, kind: 'RECENT' });
  }

  // 2. Popular categories not already on a chip.
  const counts = new Map<string, number>();
  for (const e of expenses) {
    if (e.categoryId !== OTHER && isActive(e.categoryId)) counts.set(e.categoryId, (counts.get(e.categoryId) ?? 0) + 1);
  }
  const popular = [...counts.keys()].sort(
    (a, b) => counts.get(b)! - counts.get(a)! || order(a) - order(b) || (a < b ? -1 : 1),
  );
  const shownCats = () => new Set(visible.map((v) => v.categoryId));
  for (const id of popular) {
    if (!shownCats().has(id)) push({ label: labelOf(id), categoryId: id, kind: 'CATEGORY' });
  }

  // 3. Curated defaults, so even an empty group shows four chips.
  for (const d of DEFAULTS) {
    if (isActive(d.categoryId) && !shownCats().has(d.categoryId)) push(d);
  }
  for (const d of DEFAULTS) if (isActive(d.categoryId)) push(d);

  const covered = shownCats();
  const more = active
    .filter((c) => !covered.has(c.categoryId))
    .sort((a, b) => order(a.categoryId) - order(b.categoryId) || (a.label < b.label ? -1 : 1))
    .map((c) => ({ label: labelOf(c.categoryId), categoryId: c.categoryId, kind: 'CATEGORY' as const }));

  return { visible, more };
}
