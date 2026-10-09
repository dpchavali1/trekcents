// "+ Add person" mid-trip (spec 3.3, TC-GRP-003). Works offline: the person
// is saved on this phone with the change queued for upload. Adding someone
// never gives anyone app access; that is what Invite is for (spec 3.2).
import React, { useRef, useState } from 'react';
import { Text, View, type TextInput } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Chip, ChipRow, Field, Notice } from '../../components/ui';
import type { Expense, JoiningPolicy } from '../../domain/allocate';
import { compareDates, type LocalDate } from '../../domain/dates';
import { LIMITS } from '../../domain/groupCommands';
import type { ParticipantDoc } from '../../domain/schema';
import { type as fontSize, useTheme } from '../../theme';
import { useAppData } from '../app/AppData';
import { StepButton } from '../expenses/ExpenseForm';
import { dateLabel, dayLabel, plural, shiftDate } from '../format';
import { joinPreview } from './joinPreview';
import { ShareChanges } from './ShareEarlierSheet';

export function AddPersonSheet({
  visible,
  groupId,
  people,
  expenses,
  accountingStartDate,
  currencyCode,
  today,
  onSaved,
  onClose,
}: {
  visible: boolean;
  groupId: string;
  people: readonly ParticipantDoc[];
  expenses: readonly Expense[];
  accountingStartDate: LocalDate;
  currencyCode: string;
  today: LocalDate;
  onSaved: (notice: string) => void;
  onClose: () => void;
}) {
  const app = useAppData();
  const t = useTheme();
  const firstDay = compareDates(today, accountingStartDate) < 0 ? accountingStartDate : today;
  const [name, setName] = useState('');
  const [policy, setPolicy] = useState<JoiningPolicy>('PROSPECTIVE');
  const [from, setFrom] = useState<LocalDate>(firstDay);
  const [nameError, setNameError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<TextInput>(null);
  // Same ids for every tap and retry from this sheet (AT-033).
  const draft = useRef<{ participantId: string; clientOperationId: string } | null>(null);
  draft.current ??= { participantId: app.deps.uuid(), clientOperationId: app.deps.uuid() };

  const trimmed = name.trim();
  const sameName = trimmed && people.some((p) => p.displayName.trim().toLowerCase() === trimmed.toLowerCase());
  const newcomer: ParticipantDoc = {
    participantId: draft.current.participantId,
    displayName: trimmed || 'New person',
    joiningPolicy: policy,
    effectiveFromDate: policy === 'RETROACTIVE' ? accountingStartDate : from,
    isActive: true,
    addedAt: 0,
    addedByUid: '',
    revision: 0,
    updatedAt: 0,
    updatedByUid: '',
  };
  const preview = joinPreview(expenses, people, [...people, newcomer], accountingStartDate);
  const full = people.length >= LIMITS.participants;

  function reset() {
    setName('');
    setPolicy('PROSPECTIVE');
    setFrom(firstDay);
    setNameError(null);
    setProblem(null);
    draft.current = null;
  }

  async function save() {
    if (!app.uid || busy) return;
    setProblem(null);
    if (!trimmed) return fail('Enter a name.');
    if (trimmed.length > LIMITS.participantName) return fail(`Keep it under ${LIMITS.participantName} characters.`);
    setBusy(true);
    try {
      const d = draft.current!;
      await app.repo.addParticipant(
        app.uid,
        groupId,
        { participantId: d.participantId, displayName: trimmed, joiningPolicy: policy, effectiveFromDate: newcomer.effectiveFromDate },
        d.clientOperationId,
      );
      const changed = preview?.expensesAffected
        ? ` Shares changed on ${plural(preview.expensesAffected, 'expense')}; the balances below are updated.`
        : '';
      app.changed();
      app.sync();
      onSaved(`Added ${trimmed}.${changed} Saved on this phone; it uploads when you're online.`);
      reset();
      onClose();
    } catch (e) {
      setProblem(`Couldn't save on this phone: ${(e as Error).message}. Nobody was added.`);
    } finally {
      setBusy(false);
    }
  }

  function fail(message: string) {
    setNameError(message);
    nameRef.current?.focus();
  }

  const label = { color: t.ink2, fontSize: fontSize.small, fontWeight: '700' as const };
  return (
    <Sheet
      visible={visible}
      title="Add a person"
      onClose={onClose}
      testID="add-person"
      footer={
        <>
          {problem ? <Notice tone="bad">{problem}</Notice> : null}
          <Button title={`Add ${trimmed || 'person'}`} onPress={save} busy={busy} disabled={full} testID="add-person-save" />
        </>
      }
    >
      {full ? <Notice tone="warn">{`A group can have at most ${LIMITS.participants} people.`}</Notice> : null}
      <Field
        ref={nameRef}
        label="Name"
        value={name}
        onChangeText={(v) => {
          setName(v);
          setNameError(null);
        }}
        placeholder="Priya"
        maxLength={LIMITS.participantName + 10}
        error={nameError}
        testID="add-person-name"
      />
      {sameName ? <Body small muted>{`Someone is already called ${trimmed}. That's fine; they stay separate people.`}</Body> : null}

      <View style={{ gap: 8 }}>
        <Text style={label}>What should they share?</Text>
        <ChipRow>
          <Chip label="Share from joining day onward" selected={policy === 'PROSPECTIVE'} onPress={() => setPolicy('PROSPECTIVE')} testID="add-person-prospective" />
          <Chip label="Share earlier costs too" selected={policy === 'RETROACTIVE'} onPress={() => setPolicy('RETROACTIVE')} testID="add-person-retroactive" />
        </ChipRow>
        {policy === 'PROSPECTIVE' ? (
          <View style={{ gap: 6 }}>
            <View accessible accessibilityLabel={`Joining day, ${dayLabel(from, today)}`} style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 }}>
              <Text style={[label, { flexGrow: 1 }]}>Joining day</Text>
              {compareDates(from, accountingStartDate) > 0 ? (
                <StepButton label="Previous day" glyph="‹" onPress={() => setFrom(shiftDate(from, -1))} testID="add-person-date-prev" />
              ) : null}
              <Text style={{ color: t.ink, fontSize: fontSize.body, fontWeight: '700', minWidth: 96, textAlign: 'center' }} testID="add-person-date">
                {dayLabel(from, today)}
              </Text>
              <StepButton label="Next day" glyph="›" onPress={() => setFrom(shiftDate(from, 1))} testID="add-person-date-next" />
            </View>
            <Body small muted>{`They share expenses dated ${dateLabel(from)} or later, even ones added afterwards. Earlier ones stay as they are.`}</Body>
          </View>
        ) : (
          <Body small muted>{`They share everything split between everyone since the group started (${dateLabel(accountingStartDate)}).`}</Body>
        )}
      </View>
      <ShareChanges preview={preview} currencyCode={currencyCode} />
      <Body small muted>Adding someone here doesn’t let them see the group. Use Invite for that.</Body>
    </Sheet>
  );
}
