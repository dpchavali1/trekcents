import { tr } from '../../i18n/core';
// New-group form rules (spec 3.1). English until T11.
import { LIMITS, descriptionFits, normalizeDescription } from '../../domain/groupCommands';

export interface GroupFormErrors {
  name?: string;
  people?: string;
  description?: string;
}

// What the group is for: optional; the same rule the server applies.
export function descriptionError(text: string): string | undefined {
  return descriptionFits(normalizeDescription(text)) ? undefined
    : tr("Keep it to {0} short lines, at most {1} characters.", [LIMITS.descriptionLines, LIMITS.description]);
}

export function validateGroupForm(name: string, names: readonly string[], description = ''): GroupFormErrors {
  const errors: GroupFormErrors = {};
  const n = name.trim();
  if (!n) errors.name = tr("Give the group a name, like “Goa trip”.");
  else if (n.length > LIMITS.groupName) errors.name = tr("Keep it under {0} characters.", [LIMITS.groupName]);
  const people = names.map((x) => x.trim()).filter(Boolean);
  const keys = people.map((x) => x.toLowerCase());
  if (!people.length) errors.people = tr("Add at least one person who shares costs.");
  else if (people.some((x) => x.length > LIMITS.participantName)) errors.people = tr("Names must be under {0} characters.", [LIMITS.participantName]);
  else if (new Set(keys).size !== keys.length) errors.people = tr("Two people have the same name. Add an initial to tell them apart.");
  const d = descriptionError(description);
  if (d) errors.description = d;
  return errors;
}
