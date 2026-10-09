// "Before / after" for a membership change (spec 3.3: preview of affected
// shares before "Share earlier costs too"; spec 10.3 "Changed membership").
// All money comes from domain/summarize; this only compares two runs.
import { splitParticipantIds, type Expense, type Participant } from '../../domain/allocate';
import type { LocalDate } from '../../domain/dates';
import { summarize } from '../../domain/settle';

export interface ShareChange {
  participantId: string;
  name: string;
  beforeMinor: number;
  afterMinor: number;
}

export interface JoinPreview {
  // Automatic-split expenses whose sharers change; explicit splits never do.
  expensesAffected: number;
  changes: ShareChange[]; // only people whose share moves, by name
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

// `after` is the participant list with the change applied (a new person
// added, or a join policy changed). Null if either side can't be allocated.
export function joinPreview(
  expenses: readonly Expense[],
  before: readonly (Participant & { displayName: string })[],
  after: readonly (Participant & { displayName: string })[],
  accountingStartDate: LocalDate,
): JoinPreview | null {
  const live = expenses.filter((e) => !e.deletedAt);
  try {
    const a = summarize(live, before, accountingStartDate);
    const b = summarize(live, after, accountingStartDate);
    const expensesAffected = live.filter(
      (e) =>
        e.splitMode === 'AUTO_ELIGIBLE' &&
        !sameSet(splitParticipantIds(e, before, accountingStartDate), splitParticipantIds(e, after, accountingStartDate)),
    ).length;
    const changes = after
      .map((p) => ({
        participantId: p.participantId,
        name: p.displayName,
        beforeMinor: a.people.get(p.participantId)?.shareMinor ?? 0,
        afterMinor: b.people.get(p.participantId)?.shareMinor ?? 0,
      }))
      .filter((c) => c.beforeMinor !== c.afterMinor)
      .sort((x, y) => x.name.localeCompare(y.name) || x.participantId.localeCompare(y.participantId));
    return { expensesAffected, changes };
  } catch {
    return null;
  }
}
