import { tr, useLanguage } from '../../i18n/index';
// "Who paid: several people" (roadmap E4c, behind advancedSplits): one amount per person in the paid currency and a
// live line saying what is still unpaid. Only valid contributions can be accepted; the form also validates on save.
import React, { useState } from 'react';
import { View } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Field, Notice } from '../../components/ui';
import { parseAmountToMinor } from '../../domain/money';
import type { ParticipantDoc } from '../../domain/schema';
import { entryErrorMessage, paidCurrencyOf, payerRemainderText, type EntryContext, type EntryState } from './entryForm';
import { summarizeShares } from './shareSplit';

export function PayerSheet({
  visible,
  state,
  ctx,
  people,
  onDone,
  onClose,
}: {
  visible: boolean;
  state: EntryState;
  ctx: EntryContext;
  people: readonly ParticipantDoc[];
  onDone: (patch: Pick<EntryState, 'payerTexts'>) => void;
  onClose: () => void;
}) {
  useLanguage();
  const code = paidCurrencyOf(state, ctx);
  // The one payer chosen so far starts with the whole amount; edits stay in the sheet until Done.
  const start = () => state.payerTexts ?? (state.payerId ? { [state.payerId]: state.amountText } : {});
  const [texts, setTexts] = useState<Record<string, string>>(start);
  const [opened, setOpened] = useState(visible);
  if (visible !== opened) {
    setOpened(visible);
    if (visible) setTexts(start());
  }

  const amount = parseAmountToMinor(state.amountText, code);
  const summary = summarizeShares('EXACT', texts, amount.ok ? amount.value : null, code);
  const invalid = summary.bad.length > 0 || summary.shares.length === 0 || (summary.remaining !== null && summary.remaining !== 0n);
  const done = () => {
    if (invalid) return;
    onDone({ payerTexts: texts });
    onClose();
  };

  return (
    <Sheet
      visible={visible}
      title={tr("Who paid")}
      onClose={onClose}
      testID="payer-sheet"
      footer={<Button title={tr("Done")} onPress={done} disabled={invalid} testID="payer-done" />}
    >
      <View style={{ gap: 10 }}>
        <Body small muted>{tr("Type what each person paid, in {0}. Leave anyone out with 0.", [code])}</Body>
        {people.map((p) => (
          <Field
            key={p.participantId}
            label={p.displayName}
            prefix={code}
            value={texts[p.participantId] ?? ''}
            onChangeText={(v) => setTexts({ ...texts, [p.participantId]: v })}
            placeholder="0"
            keyboardType="decimal-pad"
            testID={`payer-amount-${p.participantId}`}
          />
        ))}
        {summary.bad.length === 0 && summary.remaining !== null ? (
          <Notice tone={summary.remaining === 0n ? 'good' : 'warn'}>{payerRemainderText(summary.remaining, code)}</Notice>
        ) : null}
        {summary.bad.length ? (
          <Notice tone="warn">{entryErrorMessage({ field: 'payer', code: 'BAD_AMOUNTS', participantIds: summary.bad }, ctx)}</Notice>
        ) : null}
      </View>
    </Sheet>
  );
}
