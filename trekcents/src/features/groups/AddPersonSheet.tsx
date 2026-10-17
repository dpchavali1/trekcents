import { message, rememberMessage, errorMessage, tr } from '../../i18n/index';
// "+ Add person" mid-trip (spec 3.3, TC-GRP-003). Works offline: the person
// is saved on this phone with the change queued for upload. Adding someone
// never gives anyone app access; that is what Invite is for (spec 3.2).
import React, { useRef, useState } from 'react';
import { Text, View, type TextInputInstance } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Chip, ChipRow, Field, Notice } from '../../components/ui';
import type { Expense, JoiningPolicy } from '../../domain/allocate';
import { compareDates, type LocalDate } from '../../domain/dates';
import { LIMITS } from '../../domain/groupCommands';
import type { ParticipantDoc } from '../../domain/schema';
import { type as fontSize, useTheme } from '../../theme';
import { useAppData } from '../app/AppData';
import { StepButton } from '../expenses/ExpenseForm';
import { dateLabel, dayLabel, pluralMessage, shiftDate } from '../format';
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
  const nameRef = useRef<TextInputInstance>(null);
  // Same ids for every tap and retry from this sheet (AT-033).
  const [draft, setDraft] = useState(() => ({ participantId: app.deps.uuid(), clientOperationId: app.deps.uuid() }));

  const trimmed = name.trim();
  const sameName = trimmed && people.some((p) => p.displayName.trim().toLowerCase() === trimmed.toLowerCase());
  const newcomer: ParticipantDoc = {
    participantId: draft.participantId,
    displayName: trimmed || tr("New person"),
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
    setDraft({ participantId: app.deps.uuid(), clientOperationId: app.deps.uuid() });
  }

  async function save() {
    if (!app.uid || busy) return;
    setProblem(null);
    if (!trimmed) return fail(tr("Enter a name."));
    if (trimmed.length > LIMITS.participantName) return fail(tr("Keep it under {0} characters.", [LIMITS.participantName]));
    setBusy(true);
    try {
      const d = draft;
      await app.repo.addParticipant(
        app.uid,
        groupId,
        { participantId: d.participantId, displayName: trimmed, joiningPolicy: policy, effectiveFromDate: newcomer.effectiveFromDate },
        d.clientOperationId,
      );
      const changed = preview?.expensesAffected
        ? message(" Shares changed on {0}; the balances below are updated.", [pluralMessage(preview.expensesAffected, 'expense')])
        : '';
      app.changed();
      app.sync();
      onSaved(rememberMessage("Added {0}.{1} Saved on this phone; it uploads when you're online.", [trimmed, changed]));
      reset();
      onClose();
    } catch (e) {
      setProblem(rememberMessage("Couldn't save on this phone: {0}. Nobody was added.", [errorMessage((e as Error).message)]));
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
      title={tr("Add a person")}
      onClose={onClose}
      testID="add-person"
      footer={
        <>
          {problem ? <Notice tone="bad">{tr(problem)}</Notice> : null}
          <Button title={tr("Add {0}", [trimmed || 'person'])} onPress={save} busy={busy} disabled={full} testID="add-person-save" />
        </>
      }
    >
      {full ? <Notice tone="warn">{tr("A group can have at most {0} people.", [LIMITS.participants])}</Notice> : null}
      <Field
        ref={nameRef}
        label={tr("Name")}
        value={name}
        onChangeText={(v) => {
          setName(v);
          setNameError(null);
        }}
        placeholder={tr("Priya")}
        maxLength={LIMITS.participantName + 10}
        error={nameError}
        testID="add-person-name"
      />
      {sameName ? <Body small muted>{tr("Someone is already called {0}. That's fine; they stay separate people.", [trimmed])}</Body> : null}

      <View style={{ gap: 8 }}>
        <Text style={label}>{tr("What should they share?")}</Text>
        <ChipRow>
          <Chip label={tr("Share from joining day onward")} selected={policy === 'PROSPECTIVE'} onPress={() => setPolicy('PROSPECTIVE')} testID="add-person-prospective" />
          <Chip label={tr("Share earlier costs too")} selected={policy === 'RETROACTIVE'} onPress={() => setPolicy('RETROACTIVE')} testID="add-person-retroactive" />
        </ChipRow>
        {policy === 'PROSPECTIVE' ? (
          <View style={{ gap: 6 }}>
            <View accessible accessibilityLabel={tr("Joining day, {0}", [dayLabel(from, today)])} style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 }}>
              <Text style={[label, { flexGrow: 1 }]}>{tr("Joining day")}</Text>
              {compareDates(from, accountingStartDate) > 0 ? (
                <StepButton label={tr("Previous day")} icon="chevronLeft" onPress={() => setFrom(shiftDate(from, -1))} testID="add-person-date-prev" />
              ) : null}
              <Text style={{ color: t.ink, fontSize: fontSize.body, fontWeight: '700', minWidth: 96, textAlign: 'center' }} testID="add-person-date">
                {dayLabel(from, today)}
              </Text>
              <StepButton label={tr("Next day")} icon="chevronRight" onPress={() => setFrom(shiftDate(from, 1))} testID="add-person-date-next" />
            </View>
            <Body small muted>{tr("They share expenses dated {0} or later, even ones added afterwards. Earlier ones stay as they are.", [dateLabel(from)])}</Body>
          </View>
        ) : (
          <Body small muted>{tr("They share everything split between everyone since the group started ({0}).", [dateLabel(accountingStartDate)])}</Body>
        )}
      </View>
      <ShareChanges preview={preview} currencyCode={currencyCode} />
      <Body small muted>{tr("Adding someone here doesn’t let them see the group. Use Invite for that.")}</Body>
    </Sheet>
  );
}
