// Fields shared by the "Add an expense" card and the edit sheet (spec 2.4).
// State and validation live in ./entryForm; this only renders them.
import React, { forwardRef, useImperativeHandle, useRef } from 'react';
import { AccessibilityInfo, Pressable, Text, View, type TextInput } from 'react-native';
import { Chip, ChipRow, ErrorText, Field } from '../../components/ui';
import { BUILT_IN_CATEGORIES } from '../../domain/categories';
import type { ParticipantDoc } from '../../domain/schema';
import type { QuickPick } from '../../domain/quickpicks';
import { TOUCH, type as fontSize, useTheme } from '../../theme';
import { dayLabel, shiftDate } from '../format';
import { categoryFor, entryErrorMessage, type EntryContext, type EntryError, type EntryField, type EntryState } from './entryForm';

export interface ExpenseFormHandle {
  focus(field: EntryField): void;
}

const SYMBOL: Record<string, string> = { INR: '₹', EUR: '€', GBP: '£' };

export const ExpenseForm = forwardRef<
  ExpenseFormHandle,
  {
    state: EntryState;
    onChange: (patch: Partial<EntryState>) => void;
    errors: readonly EntryError[];
    ctx: EntryContext;
    payers: readonly ParticipantDoc[];
    today: string;
    quickPicks?: { visible: readonly QuickPick[]; moreCount: number; onMore: () => void };
    onChangeCategory: () => void;
    photo: { attached: boolean; onAdd: () => void; onRemove: () => void };
    testID?: string;
  }
>(function ExpenseForm({ state, onChange, errors, ctx, payers, today, quickPicks, onChangeCategory, photo, testID = 'entry' }, ref) {
  const t = useTheme();
  const amountRef = useRef<TextInput>(null);
  const descriptionRef = useRef<TextInput>(null);
  const payerRef = useRef<View>(null);
  const dateRef = useRef<View>(null);

  useImperativeHandle(ref, () => ({
    focus(field) {
      if (field === 'amount') amountRef.current?.focus();
      else if (field === 'description') descriptionRef.current?.focus();
      else {
        const target = field === 'payer' ? payerRef.current : dateRef.current;
        if (target) AccessibilityInfo.sendAccessibilityEvent(target, 'focus');
      }
    },
  }));

  const err = (field: EntryField) => {
    const e = errors.find((x) => x.field === field);
    return e ? entryErrorMessage(e, ctx) : null;
  };
  const category = categoryFor(state, ctx);
  const categoryLabel = BUILT_IN_CATEGORIES.find((c) => c.id === category.categoryId)?.label ?? category.categoryId;
  const label = { color: t.ink2, fontSize: fontSize.small, fontWeight: '700' as const };

  return (
    <View style={{ gap: 14 }}>
      <Field
        ref={amountRef}
        label={`Amount (${ctx.currencyCode})`}
        prefix={SYMBOL[ctx.currencyCode] ?? ctx.currencyCode}
        value={state.amountText}
        onChangeText={(amountText) => onChange({ amountText })}
        keyboardType="decimal-pad"
        placeholder="0.00"
        error={err('amount')}
        testID={`${testID}-amount`}
        style={{ fontSize: fontSize.heading, fontWeight: '700' }}
      />

      <Field
        ref={descriptionRef}
        label="What was it for?"
        value={state.description}
        onChangeText={(description) => onChange({ description })}
        placeholder="Dinner, petrol, tickets…"
        error={err('description')}
        testID={`${testID}-description`}
        maxLength={120}
      />

      {quickPicks ? (
        <View style={{ gap: 8 }}>
          <Text style={label}>Or tap one</Text>
          <ChipRow>
            {quickPicks.visible.map((q) => (
              <Chip
                key={`${q.kind}-${q.label}`}
                label={q.label}
                selected={state.description === q.label && state.chosenCategoryId === q.categoryId}
                // Prefills, stays editable (AT-018).
                onPress={() => onChange({ description: q.label, chosenCategoryId: q.categoryId })}
                testID={`${testID}-pick-${q.label}`}
              />
            ))}
            {quickPicks.moreCount ? (
              <Chip label={`More (${quickPicks.moreCount})`} onPress={quickPicks.onMore} testID={`${testID}-more`} />
            ) : null}
          </ChipRow>
        </View>
      ) : null}

      <View style={{ gap: 8 }}>
        <View ref={payerRef} accessible accessibilityRole="header" accessibilityLabel={err('payer') ? `Who paid. ${err('payer')}` : 'Who paid'}>
          <Text style={label}>Who paid</Text>
        </View>
        <ChipRow>
          {payers.map((p) => (
            <Chip
              key={p.participantId}
              label={p.displayName}
              selected={state.payerId === p.participantId}
              onPress={() => onChange({ payerId: p.participantId })}
              testID={`${testID}-payer-${p.participantId}`}
            />
          ))}
        </ChipRow>
        {err('payer') ? <ErrorText>{err('payer')}</ErrorText> : null}
      </View>

      <Row label="Category" value={categoryLabel} action="Change" onPress={onChangeCategory} testID={`${testID}-category`} />

      <View style={{ gap: 6 }}>
        <View ref={dateRef} accessible accessibilityLabel={`Date, ${dayLabel(state.expenseDate, today)}`} style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 }}>
          <Text style={[label, { flexGrow: 1 }]}>Date</Text>
          <StepButton label="Previous day" glyph="‹" onPress={() => onChange({ expenseDate: shiftDate(state.expenseDate, -1) })} testID={`${testID}-date-prev`} />
          <Text style={{ color: t.ink, fontSize: fontSize.body, fontWeight: '700', minWidth: 96, textAlign: 'center' }} testID={`${testID}-date`}>
            {dayLabel(state.expenseDate, today)}
          </Text>
          <StepButton label="Next day" glyph="›" onPress={() => onChange({ expenseDate: shiftDate(state.expenseDate, 1) })} testID={`${testID}-date-next`} />
        </View>
        {err('date') ? <ErrorText>{err('date')}</ErrorText> : null}
      </View>

      {/* Split changes (explicit people) arrive with the T10 sheet. */}
      <Row label="Split" value="Everyone sharing on this date" />

      {photo.attached ? (
        <Row label="Bill photo" value="✓ Attached" action="Remove" onPress={photo.onRemove} testID={`${testID}-photo-remove`} />
      ) : (
        <Chip label="📷 Add a bill photo" onPress={photo.onAdd} testID={`${testID}-photo`} />
      )}
    </View>
  );
});

function Row({ label, value, action, onPress, testID }: { label: string; value: string; action?: string; onPress?: () => void; testID?: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, minHeight: TOUCH }}>
      <Text style={{ color: t.ink2, fontSize: fontSize.small, fontWeight: '700' }}>{label}:</Text>
      <Text style={{ color: t.ink, fontSize: fontSize.body, flexGrow: 1, flexShrink: 1 }}>{value}</Text>
      {action && onPress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${action} ${label.toLowerCase()}`}
          onPress={onPress}
          testID={testID}
          style={{ minHeight: TOUCH, minWidth: TOUCH, justifyContent: 'center', paddingHorizontal: 8 }}
        >
          <Text style={{ color: t.accent, fontSize: fontSize.body, fontWeight: '700' }}>{action}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function StepButton({ label, glyph, onPress, testID }: { label: string; glyph: string; onPress: () => void; testID?: string }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      testID={testID}
      style={{ minWidth: TOUCH, minHeight: TOUCH, alignItems: 'center', justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: t.line, backgroundColor: t.surface }}
    >
      <Text style={{ color: t.ink, fontSize: 24, fontWeight: '700' }}>{glyph}</Text>
    </Pressable>
  );
}
