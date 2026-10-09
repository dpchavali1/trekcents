// "Share earlier costs too" for someone who joined later (spec 3.3): shows
// the proposed share changes first and acts only on the explicit button.
// Only automatic splits change; splits chosen by person stay as they are.
import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { ConfirmSheet } from '../../components/Sheet';
import { Body, Notice } from '../../components/ui';
import type { Expense } from '../../domain/allocate';
import type { LocalDate } from '../../domain/dates';
import { formatMoney } from '../../domain/money';
import type { ParticipantDoc } from '../../domain/schema';
import { useTheme } from '../../theme';
import { useAppData } from '../app/AppData';
import { dateLabel, plural } from '../format';
import { joinPreview, type JoinPreview } from './joinPreview';

export function ShareChanges({ preview, currencyCode }: { preview: JoinPreview | null; currencyCode: string }) {
  const t = useTheme();
  if (!preview) return <Notice tone="warn">The overview isn’t ready yet, so the change in shares can’t be shown.</Notice>;
  if (!preview.changes.length) return <Body muted>Nobody’s share changes.</Body>;
  return (
    <View style={{ gap: 6 }} testID="share-changes">
      <Body small muted>{`Changes who shares ${plural(preview.expensesAffected, 'expense')} split between everyone:`}</Body>
      {preview.changes.map((c) => (
        <View key={c.participantId} style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, borderBottomWidth: 1, borderBottomColor: t.line, paddingVertical: 4 }}>
          <Body style={{ fontWeight: '700', flexShrink: 1 }}>{c.name}</Body>
          <Body>{`Share ${formatMoney(c.beforeMinor, currencyCode)} → ${formatMoney(c.afterMinor, currencyCode)}`}</Body>
        </View>
      ))}
    </View>
  );
}

export function ShareEarlierSheet({
  groupId,
  person,
  people,
  expenses,
  accountingStartDate,
  currencyCode,
  onDone,
  onCancel,
}: {
  groupId: string;
  person: ParticipantDoc | null;
  people: readonly ParticipantDoc[];
  expenses: readonly Expense[];
  accountingStartDate: LocalDate;
  currencyCode: string;
  onDone: (notice: string) => void;
  onCancel: () => void;
}) {
  const app = useAppData();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // One operation per confirmation sheet (AT-033).
  const opId = useRef<string | null>(null);
  useEffect(() => {
    opId.current = null;
  }, [person?.participantId]);
  if (!person) return null;
  const after = people.map((p) => (p.participantId === person.participantId ? { ...p, joiningPolicy: 'RETROACTIVE' as const } : p));
  const preview = joinPreview(expenses, people, after, accountingStartDate);

  async function confirm() {
    if (busy) return;
    opId.current ??= app.deps.uuid();
    setBusy(true);
    setProblem(null);
    try {
      await app.repo.updateParticipant(app.uid!, groupId, { participantId: person!.participantId, joiningPolicy: 'RETROACTIVE' }, opId.current!);
      app.changed();
      app.sync();
      onDone(
        `${person!.displayName} now shares costs from the start. ${
          preview?.expensesAffected ? `Shares changed on ${plural(preview.expensesAffected, 'expense')}; the balances below are updated. ` : ''
        }Saved on this phone; it uploads when you're online.`,
      );
    } catch (e) {
      setProblem(`Couldn't save on this phone: ${(e as Error).message}. Nothing changed.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmSheet
      visible
      testID="share-earlier"
      title={`${person.displayName} shares earlier costs too?`}
      message={`${person.displayName} joined on ${dateLabel(person.effectiveFromDate)}. From now on they also share everything split between everyone since ${dateLabel(accountingStartDate)}. Splits chosen by person don't change.`}
      confirmLabel="Share earlier costs"
      cancelLabel="Keep as it is"
      busy={busy}
      onConfirm={confirm}
      onCancel={onCancel}
    >
      <ShareChanges preview={preview} currencyCode={currencyCode} />
      {problem ? <Notice tone="bad">{problem}</Notice> : null}
    </ConfirmSheet>
  );
}
