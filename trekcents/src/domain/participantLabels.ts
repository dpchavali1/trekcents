// Group-scoped names for people (docs/IDENTITY_ISOLATION_DESIGN.md "Reports and user-visible identity"). People who
// share a name, ignoring case and spacing, get a short suffix derived from their participant ID, for example
// "Alex · P7K4". The suffix only tells people apart in this group; it is not secret and never proves who anyone is.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const MAX_SUFFIX = 12;

const nameKey = (name: string) => name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase();
function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
// Each character depends only on the ID and its position, so a longer suffix extends a shorter one.
const suffix = (participantId: string, length: number) => Array.from({ length }, (_, i) => ALPHABET[fnv1a(`${participantId}#${i}`) % ALPHABET.length]).join('');

/** participantId → the name to show for them in this group. Unique names are returned unchanged. */
export function participantLabels(participants: readonly { participantId: string; displayName: string }[]): Map<string, string> {
  const counts = new Map<string, number>();
  for (const p of participants) counts.set(nameKey(p.displayName), (counts.get(nameKey(p.displayName)) ?? 0) + 1);
  // The shortest suffix (at least 4) under which no label matches another label or anyone's own name; past
  // MAX_SUFFIX the full participant ID is used.
  for (let length = 4; ; length++) {
    const labels = new Map(participants.map(p => [p.participantId, counts.get(nameKey(p.displayName))! > 1
      ? `${p.displayName.trim()} · ${length > MAX_SUFFIX ? p.participantId : suffix(p.participantId, length)}`
      : p.displayName]));
    if (length > MAX_SUFFIX || new Set([...labels.values()].map(nameKey)).size === labels.size) return labels;
  }
}

/** The same people with `displayName` replaced by their group-scoped label, for screens that show or pick people. */
export function withParticipantLabels<T extends { participantId: string; displayName: string }>(participants: readonly T[]): T[] {
  const labels = participantLabels(participants);
  return participants.map(p => (labels.get(p.participantId) === p.displayName ? p : { ...p, displayName: labels.get(p.participantId)! }));
}
