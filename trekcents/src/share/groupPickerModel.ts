// Which groups a share may go to, and how they are listed (spec 6).
import type { HomeGroupCard } from '../data/groups';

export type PickerCard = Pick<HomeGroupCard, 'groupId' | 'name' | 'role' | 'revoked' | 'archived'>;

export interface PickerModel<T extends PickerCard> {
  active: T[]; // writable, not archived; the recently used group first
  archived: T[]; // writable, shown under a collapsed section
  viewOnly: T[]; // visible but disabled
  writableCount: number;
  onlyWritableId: string | null; // preselected when it is the only choice
}

export function buildPickerModel<T extends PickerCard>(cards: readonly T[], recentGroupId: string | null): PickerModel<T> {
  // Revoked groups are never offered, not even disabled.
  const visible = cards.filter((c) => !c.revoked);
  const writable = visible.filter((c) => c.role !== 'viewer');
  const active = writable.filter((c) => !c.archived);
  const recent = active.find((c) => c.groupId === recentGroupId);
  return {
    active: recent ? [recent, ...active.filter((c) => c !== recent)] : active,
    archived: writable.filter((c) => c.archived),
    viewOnly: visible.filter((c) => c.role === 'viewer'),
    writableCount: writable.length,
    onlyWritableId: writable.length === 1 ? writable[0].groupId : null,
  };
}
