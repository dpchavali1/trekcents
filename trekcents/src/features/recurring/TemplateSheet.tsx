import { errorMessage, rememberMessage, tr, useLanguage } from '../../i18n/index';
// New or edited recurring expense (roadmap G4): the add-expense fields, limited to one payer and an equal split in the
// group currency, plus how often it repeats. The date is the first occurrence. Saved on this phone first.
import React, { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Chip, ChipRow, Notice } from '../../components/ui';
import { FREQUENCIES, MAX_INTERVALS, type Frequency } from '../../domain/recurrence';
import type { ParticipantDoc, RecurringDoc } from '../../domain/schema';
import { type as fontSize, useTheme, space } from '../../theme';
import { useAppData } from '../app/AppData';
import { CategoryPicker } from '../categories/CategoryPicker';
import { emptyEntry, fieldsTouchedBy, validateEntry, type EntryContext, type EntryError, type EntryState } from '../expenses/entryForm';
import { ExpenseForm, StepButton, type ExpenseFormHandle } from '../expenses/ExpenseForm';
import { SplitSheet } from '../expenses/SplitSheet';
import { entryFromTemplate, fieldsOf, scheduleLabel, templateFromEntry, type Schedule } from './recurringModel';

const frequencyLabel = (f: Frequency) => ({
  DAILY: tr("Daily"), WEEKLY: tr("Weekly"), MONTHLY: tr("Monthly"), MONTHLY_LAST_DAY: tr("Last day of month"), YEARLY: tr("Yearly"),
})[f];

export function TemplateSheet({ ctx, payers, today, initialPayerId, template, seed, onClose, onSaved }: {
  ctx: EntryContext;
  payers: readonly ParticipantDoc[];
  today: string;
  initialPayerId: string | null;
  template: RecurringDoc | null; // null = new
  seed?: EntryState | null; // a new template starting from an existing expense
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  useLanguage();
  const t = useTheme();
  const app = useAppData();
  const [state, setState] = useState<EntryState>(() => (template ? entryFromTemplate(template, template.startDate, ctx.currencyCode) : seed ?? emptyEntry(today, initialPayerId)));
  const [schedule, setSchedule] = useState<Schedule>(() => (template ? { frequency: template.frequency, interval: template.interval } : { frequency: 'MONTHLY', interval: 1 }));
  const [errors, setErrors] = useState<EntryError[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<'none' | 'category' | 'split'>('none');
  const form = useRef<ExpenseFormHandle>(null);
  // One template id per open sheet, so a double tap or retry can't make a second one. One operation id per distinct
  // submission: the same content reuses it (a replay), changed content gets a new one instead of being refused as reused.
  const ids = useRef({ recurringId: template?.recurringId ?? app.deps.uuid(), key: '', operationId: '' });
  // Set when a create of this sheet's own template turns out to have been saved already: later saves edit it.
  const landed = useRef(false);

  const change = (patch: Partial<EntryState>) => {
    setState((s) => ({ ...s, ...patch }));
    const touched = fieldsTouchedBy(patch);
    setErrors((es) => es.filter((e) => !touched.includes(e.field)));
  };

  async function save() {
    if (!app.uid || busy) return;
    setProblem(null);
    const r = validateEntry(state, ctx, app.deps.now());
    if (!r.ok) {
      setErrors(r.errors);
      form.current?.focus(r.first);
      return;
    }
    const kept = template ? { endDate: template.endDate, doneThrough: template.doneThrough } : undefined;
    const fields = templateFromEntry(r.expense, schedule, ids.current.recurringId, kept);
    if (!fields) return setProblem(tr("A recurring expense has one payer and splits equally."));
    const uid = app.uid;
    const send = (operationId: string) => template || landed.current
      ? app.repo.updateRecurring(uid, ctx.groupId, { recurring: template ? { ...fieldsOf(template), ...fields } : fields }, operationId)
      : app.repo.addRecurring(uid, ctx.groupId, fields, operationId);
    const key = JSON.stringify([landed.current, fields]);
    if (ids.current.key !== key) ids.current = { ...ids.current, key, operationId: app.deps.uuid() };
    setBusy(true);
    try {
      try { await send(ids.current.operationId); }
      catch (e) {
        // The id is this sheet's own, so it exists only if this save reported failure after committing: the next one edits it.
        if (!template && !landed.current) landed.current = (await app.repo.listRecurring(uid, ctx.groupId).catch(() => [])).some((v) => v.doc.recurringId === fields.recurringId);
        throw e;
      }
      app.changed();
      app.sync();
      onSaved(rememberMessage("Saved “{0}”: {1}.", [fields.description, scheduleLabel(schedule)]));
    } catch (e) {
      setProblem(errorMessage((e as Error).message));
    } finally {
      setBusy(false);
    }
  }

  const label = { color: t.ink2, fontSize: fontSize.small, fontWeight: '700' as const };
  return (
    <Sheet visible title={template ? tr("Edit recurring expense") : tr("New recurring expense")} onClose={() => !busy && onClose()} testID="template-sheet">
      <Body small muted>{tr("When a date comes round, the group screen offers to add it. The amount can be changed each time.")}</Body>
      <ExpenseForm
        ref={form}
        state={state}
        onChange={change}
        errors={errors}
        ctx={ctx}
        payers={payers}
        today={today}
        onChangeCategory={() => setSheet('category')}
        onPickCurrency={() => undefined}
        onChangeSplit={() => setSheet('split')}
        onSeveralPayers={() => undefined}
        equalOnly
        testID="template"
      />
      <View style={{ gap: space.sm }}>
        <Text style={label}>{tr("Repeats")}</Text>
        <ChipRow>
          {FREQUENCIES.map((f) => (
            <Chip key={f} label={frequencyLabel(f)} selected={schedule.frequency === f} onPress={() => setSchedule((s) => ({ frequency: f, interval: Math.min(s.interval, MAX_INTERVALS[f]) }))} testID={`template-frequency-${f}`} />
          ))}
        </ChipRow>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <StepButton label={tr("Closer together")} icon="chevronLeft" onPress={() => setSchedule((s) => ({ ...s, interval: Math.max(1, s.interval - 1) }))} testID="template-interval-less" />
          <Text style={{ color: t.ink, fontSize: fontSize.body, fontWeight: '700', flexGrow: 1, textAlign: 'center' }} testID="template-schedule">{scheduleLabel(schedule)}</Text>
          <StepButton label={tr("Further apart")} icon="chevronRight" onPress={() => setSchedule((s) => ({ ...s, interval: Math.min(MAX_INTERVALS[s.frequency], s.interval + 1) }))} testID="template-interval-more" />
        </View>
      </View>
      <Button title={template ? tr("Save recurring expense") : tr("Create recurring expense")} busy={busy} onPress={() => void save()} testID="template-save" />
      {problem ? <Notice tone="bad">{problem}</Notice> : null}
      <CategoryPicker
        groupId={ctx.groupId}
        visible={sheet === 'category'}
        categories={ctx.categories}
        overrides={ctx.overrides}
        description={state.description}
        selectedKey={state.chosenCategoryId}
        onPick={(key) => change({ chosenCategoryId: key })}
        onClose={() => setSheet('none')}
        testID="template-category-sheet"
      />
      <SplitSheet visible={sheet === 'split'} state={state} ctx={ctx} people={payers} onDone={change} onClose={() => setSheet('none')} equalOnly />
    </Sheet>
  );
}
