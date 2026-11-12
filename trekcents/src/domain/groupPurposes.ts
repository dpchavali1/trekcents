// Purpose chips on "New group" (design review 2026-11-11 F1). A tap only suggests a name; the purpose is never stored.
// Labels and examples are English translation keys: the app renders them with tr(), the web with t().
export type GroupPurpose = 'trip' | 'home' | 'event' | 'friends' | 'work' | 'other';

export const GROUP_PURPOSES: readonly { id: GroupPurpose; label: string; example: string }[] = [
  { id: 'trip', label: 'Trip', example: 'Goa weekend' },
  { id: 'home', label: 'Home', example: 'Our flat' },
  { id: 'event', label: 'Event', example: 'Birthday party' },
  { id: 'friends', label: 'Friends', example: 'Friday dinners' },
  { id: 'work', label: 'Work', example: 'Team lunch' },
  { id: 'other', label: 'Other', example: 'Shared costs' },
];

/** The name placeholder before any purpose is picked. */
export const DEFAULT_NAME_EXAMPLE = 'Goa weekend';

export const purposeExample = (id: GroupPurpose | null): string =>
  GROUP_PURPOSES.find((p) => p.id === id)?.example ?? DEFAULT_NAME_EXAMPLE;

/**
 * The name after a purpose chip is tapped. A name the person typed is kept; an empty name, or one that is still the
 * previous chip's suggestion, becomes the new suggestion (or empty again when the chip is turned off).
 */
export function nameForPurpose(name: string, previousSuggestion: string | null, nextSuggestion: string | null): string {
  const untouched = !name.trim() || (previousSuggestion !== null && name === previousSuggestion);
  return untouched ? nextSuggestion ?? '' : name;
}
