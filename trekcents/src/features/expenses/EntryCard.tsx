// "Add an expense" card, always above the dashboard (spec 2.4). Save stays
// available; a tap with problems shows them inline and focuses the first
// one (spec 2.5). Saved means saved on this phone, never "synced" (AT-044).
import React, { useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { Button, Card, Heading, Notice } from '../../components/ui';
import { newExpenseDraftIds, type ExpenseView, type LocalReceipt } from '../../data/repo';
import { BUILT_IN_CATEGORIES } from '../../domain/categories';
import { formatMoney } from '../../domain/money';
import { quickPicks } from '../../domain/quickpicks';
import type { ParticipantDoc } from '../../domain/schema';
import { useAppData } from '../app/AppData';
import { emptyEntry, validateEntry, type EntryContext, type EntryError, type EntryState } from './entryForm';
import { ExpenseForm, type ExpenseFormHandle } from './ExpenseForm';
import { PhotoSheet } from './PhotoSheet';
import { PickSheet } from './PickSheet';

const CATEGORY_OPTIONS = BUILT_IN_CATEGORIES.map((c) => ({ key: c.id, label: c.label }));

export function EntryCard({
  ctx,
  payers,
  expenses,
  today,
  initialPayerId,
  readOnly,
}: {
  ctx: EntryContext;
  payers: readonly ParticipantDoc[];
  expenses: readonly ExpenseView[];
  today: string;
  initialPayerId: string | null;
  readOnly: boolean;
}) {
  const app = useAppData();
  const [state, setState] = useState<EntryState>(() => emptyEntry(today, initialPayerId));
  const [errors, setErrors] = useState<EntryError[]>([]);
  const [receipt, setReceipt] = useState<LocalReceipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'none' | 'category' | 'more' | 'photo'>('none');
  // One id pair per draft: a double tap or retry can't mint a second expense (AT-033).
  const draft = useRef(newExpenseDraftIds(app.deps));
  const form = useRef<ExpenseFormHandle>(null);

  const picks = useMemo(
    () =>
      quickPicks(
        expenses.filter((v) => !v.deleted).map((v, i) => ({ description: v.expense.description, categoryId: v.expense.categoryId, recency: i })),
        BUILT_IN_CATEGORIES.map((c) => ({ categoryId: c.id, label: c.label, isBuiltIn: true })),
      ),
    [expenses],
  );

  const change = (patch: Partial<EntryState>) => {
    setState((s) => ({ ...s, ...patch }));
    setSaved(null);
    // Fixing a field clears its message; others stay until the next tap.
    setErrors((es) =>
      es.filter((e) => !(('amountText' in patch && e.field === 'amount') || ('description' in patch && e.field === 'description') || ('payerId' in patch && e.field === 'payer') || ('expenseDate' in patch && (e.field === 'date' || e.field === 'payer')))),
    );
  };

  async function save() {
    if (!app.uid || busy) return;
    setSaveError(null);
    const r = validateEntry({ ...state, receiptId: receipt?.receiptId ?? null }, ctx, app.deps.now());
    if (!r.ok) {
      setErrors(r.errors);
      form.current?.focus(r.first);
      return;
    }
    setErrors([]);
    setBusy(true);
    try {
      const expense = { ...r.expense, expenseId: draft.current.expenseId };
      await app.repo.addExpense(app.uid, expense, draft.current.clientOperationId, receipt ?? undefined);
      await app.groups.setLastPayer(app.uid, ctx.groupId, expense.payerParticipantId);
      setSaved(`Added “${expense.description}”, ${formatMoney(expense.convertedGroupAmountMinor, ctx.currencyCode)}. Saved on this phone; it uploads when you're online.`);
      draft.current = newExpenseDraftIds(app.deps);
      setReceipt(null);
      // Keep payer and date: the next expense is usually the same day.
      setState((s) => ({ ...emptyEntry(s.expenseDate, s.payerId) }));
      app.changed();
      app.sync();
    } catch (e) {
      setSaveError(`Couldn't save on this phone: ${(e as Error).message}. Nothing was added.`);
    } finally {
      setBusy(false);
    }
  }

  if (readOnly) {
    return (
      <Card>
        <Heading level={3}>Add an expense</Heading>
        <Notice tone="info">You can view this group. Ask the organizer for an editor invite to add expenses.</Notice>
      </Card>
    );
  }

  return (
    <Card>
      <Heading level={2}>Add an expense</Heading>
      <ExpenseForm
        ref={form}
        state={state}
        onChange={change}
        errors={errors}
        ctx={ctx}
        payers={payers}
        today={today}
        quickPicks={{ visible: picks.visible, moreCount: picks.more.length, onMore: () => setSheet('more') }}
        onChangeCategory={() => setSheet('category')}
        photo={{ attached: !!receipt, onAdd: () => setSheet('photo'), onRemove: () => setReceipt(null) }}
      />
      <View style={{ gap: 10 }}>
        <Button title="+ Add expense" onPress={save} busy={busy} testID="entry-save" />
        {saveError ? <Notice tone="bad">{saveError}</Notice> : null}
        {saved ? <Notice tone="good">{`↑ ${saved}`}</Notice> : null}
      </View>

      <PickSheet
        visible={sheet === 'category'}
        title="Pick a category"
        options={CATEGORY_OPTIONS}
        selectedKey={state.chosenCategoryId}
        onPick={(key) => change({ chosenCategoryId: key })}
        onClose={() => setSheet('none')}
        testID="category-sheet"
      />
      <PickSheet
        visible={sheet === 'more'}
        title="More suggestions"
        options={picks.more.map((q) => ({ key: q.categoryId, label: q.label }))}
        onPick={(key) => {
          const q = picks.more.find((m) => m.categoryId === key);
          if (q) change({ description: q.label, chosenCategoryId: q.categoryId });
        }}
        onClose={() => setSheet('none')}
        testID="more-sheet"
      />
      <PhotoSheet visible={sheet === 'photo'} onClose={() => setSheet('none')} onAttached={setReceipt} />
    </Card>
  );
}
