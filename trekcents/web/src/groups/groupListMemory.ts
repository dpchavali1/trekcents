import type { GroupSummary } from './api';

// The last group list Home loaded, so coming back to Home shows it (marked with its time) while it refreshes instead of
// an empty page. Memory only: gone when the tab is reloaded or closed, never written to storage or sent anywhere.
// Held for one account; another account never sees it, and sign-out, session expiry and an account change drop it.

let held: { uid: string; groups: GroupSummary[]; at: number } | null = null;
// Bumped on every clear, so a read that started before a sign-out cannot put the old account's list back afterwards.
let epoch = 0;

export const groupListEpoch = () => epoch;

export function recallGroupList(uid: string): { groups: GroupSummary[]; at: number } | null {
  return held && held.uid === uid ? { groups: held.groups, at: held.at } : null;
}

/** Ignored when the list was cleared since `since` (the epoch taken when the read started). */
export function holdGroupList(uid: string, groups: GroupSummary[], at: number, since: number): void {
  if (since !== epoch || !uid) return;
  held = { uid, groups, at };
}

/** After leaving or deleting a group: Home must not show it again from memory, even for the moment before it refreshes. */
export function dropFromGroupList(groupId: string): void {
  if (held) held = { ...held, groups: held.groups.filter((g) => g.groupId !== groupId) };
}

export function clearGroupList(): void {
  epoch++;
  held = null;
}
