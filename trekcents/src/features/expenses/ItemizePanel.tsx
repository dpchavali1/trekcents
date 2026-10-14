// "By item" inside the split sheet (roadmap F3, spec 6): one row per receipt item with who had it, then tax, service
// charge, tip and discount shared in proportion or equally. Items can be read from the attached receipt photo on the
// phone. Item names stay in this form; only each person's amount is saved (decision 5).
import React, { useState } from 'react';
import { View } from 'react-native';
import { Body, Button, Chip, ChipRow, Field, Notice } from '../../components/ui';
import { tr } from '../../i18n/index';
import { formatMoney } from '../../i18n/money';
import type { ParticipantDoc } from '../../domain/schema';
import { recognizeImageText } from '../../share/ocr';
import { nativeTextRecognizer } from '../../share/ocrNative';
import { mergeLayoutRows, parseReceiptItems, type ExtraKind } from '../../share/receiptItems';
import { draftFromReceipt, EXTRA_KINDS, newItemRow, type DraftResult, type ItemDraft, type ItemRow } from './itemizeForm';

const EXTRA_LABEL: Record<ExtraKind, () => string> = {
  TAX: () => tr("Tax"),
  SERVICE: () => tr("Service charge"),
  TIP: () => tr("Tip"),
  DISCOUNT: () => tr("Discount"),
};

export function itemizeErrorText(r: DraftResult, draft: ItemDraft): string | null {
  if (r.ok) return null;
  const name = draft.items.find((i) => i.key === r.rowKey)?.name.trim() || tr("this item");
  switch (r.error) {
    case 'NO_ITEMS': return tr("Add the items on the receipt.");
    case 'BAD_AMOUNT': return r.extra ? tr("Check the amount for {0}.", [EXTRA_LABEL[r.extra]()]) : tr("Check the price of {0}.", [name]);
    case 'UNASSIGNED': return tr("Pick who had {0}.", [name]);
    case 'NEGATIVE_SHARE': return tr("The discount is more than someone's items. Share it in proportion instead.");
    default: return tr("Charges can't be shared in proportion when the items add up to 0.");
  }
}

export function ItemizePanel({
  draft,
  onChange,
  result,
  people,
  code,
  receiptUri,
}: {
  draft: ItemDraft;
  onChange: (d: ItemDraft) => void;
  result: DraftResult;
  people: readonly ParticipantDoc[];
  code: string;
  receiptUri?: string | null;
}) {
  const [reading, setReading] = useState(false);
  const [readProblem, setReadProblem] = useState(false);
  const setRow = (key: string, patch: Partial<ItemRow>) =>
    onChange({ ...draft, items: draft.items.map((r) => (r.key === key ? { ...r, ...patch } : r)) });
  const toggle = (row: ItemRow, id: string) => {
    const cur = row.ids ?? [];
    setRow(row.key, { ids: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] });
  };
  const scan = async () => {
    if (!receiptUri) return;
    setReading(true);
    setReadProblem(false);
    const r = await recognizeImageText(nativeTextRecognizer, receiptUri, undefined, mergeLayoutRows);
    const parsed = r.ok ? parseReceiptItems(r.text.split('\n'), code) : null;
    setReading(false);
    if (parsed) onChange(draftFromReceipt(parsed, code));
    else setReadProblem(true);
  };

  return (
    <View style={{ gap: 12 }}>
      <Body small muted>{tr("Add each item and pick who had it. Tax, service and tip follow what each person had.")}</Body>
      {receiptUri && nativeTextRecognizer ? (
        <Button title={tr("Read items from the receipt photo")} tone="secondary" size="sm" icon="receipt" busy={reading} onPress={() => void scan()} testID="itemize-scan" />
      ) : null}
      {readProblem ? <Notice tone="warn">{tr("No item lines found on the photo. Add them by hand.")}</Notice> : null}
      {draft.items.map((row) => (
        <View key={row.key} style={{ gap: 6 }}>
          <Field
            label={tr("Item")}
            value={row.name}
            onChangeText={(name) => setRow(row.key, { name })}
            placeholder={tr("e.g. Pizza")}
            testID={`itemize-name-${row.key}`}
          />
          <Field
            label={tr("Price")}
            prefix={code}
            value={row.amountText}
            onChangeText={(amountText) => setRow(row.key, { amountText })}
            placeholder="0"
            keyboardType="decimal-pad"
            error={!result.ok && result.rowKey === row.key && result.error === 'BAD_AMOUNT' ? itemizeErrorText(result, draft) ?? undefined : undefined}
            testID={`itemize-price-${row.key}`}
          />
          <ChipRow>
            <Chip label={tr("Everyone")} selected={row.ids === null} onPress={() => setRow(row.key, { ids: row.ids === null ? [] : null })} testID={`itemize-everyone-${row.key}`} />
            {people.map((p) => (
              <Chip
                key={p.participantId}
                label={p.displayName}
                selected={row.ids?.includes(p.participantId) ?? false}
                onPress={() => toggle(row, p.participantId)}
                testID={`itemize-person-${row.key}-${p.participantId}`}
              />
            ))}
          </ChipRow>
          <Button
            title={tr("Remove item")}
            tone="quiet"
            size="sm"
            onPress={() => onChange({ ...draft, items: draft.items.filter((r) => r.key !== row.key) })}
            testID={`itemize-remove-${row.key}`}
          />
        </View>
      ))}
      <Button title={tr("Add item")} tone="secondary" size="sm" icon="plus" onPress={() => onChange({ ...draft, items: [...draft.items, newItemRow()] })} testID="itemize-add" />
      {EXTRA_KINDS.map((kind) => {
        const x = draft.extras[kind];
        const set = (patch: Partial<typeof x>) => onChange({ ...draft, extras: { ...draft.extras, [kind]: { ...x, ...patch } } });
        return (
          <View key={kind} style={{ gap: 6 }}>
            <Field
              label={EXTRA_LABEL[kind]()}
              prefix={code}
              value={x.amountText}
              onChangeText={(amountText) => set({ amountText })}
              placeholder="0"
              keyboardType="decimal-pad"
              error={!result.ok && result.extra === kind ? itemizeErrorText(result, draft) ?? undefined : undefined}
              testID={`itemize-extra-${kind}`}
            />
            {/[1-9]/.test(x.amountText) ? (
              <ChipRow>
                <Chip label={tr("By what each had")} selected={!x.equal} onPress={() => set({ equal: false })} testID={`itemize-prop-${kind}`} />
                <Chip label={tr("Equally")} selected={x.equal} onPress={() => set({ equal: true })} testID={`itemize-equal-${kind}`} />
              </ChipRow>
            ) : null}
          </View>
        );
      })}
      {result.ok ? (
        <Notice tone="good">{tr("Total {0}", [formatMoney(result.totalMinor, code)])}</Notice>
      ) : result.error === 'BAD_AMOUNT' ? null /* shown on the field */ : (
        <Notice tone="warn">{itemizeErrorText(result, draft)}</Notice>
      )}
      {result.ok && result.mismatchMinor !== 0 && draft.printedTotalMinor !== null ? (
        <View testID="itemize-mismatch">
          <Notice tone="warn">
            {tr("Receipt totals don't match. Review the numbers before continuing.")}{' '}
            {tr("The receipt says {0}; the items and charges add up to {1}.", [formatMoney(draft.printedTotalMinor, code), formatMoney(result.totalMinor, code)])}
          </Notice>
        </View>
      ) : null}
      <Body small muted>{tr("Item names stay on this phone. Only what each person owes is saved.")}</Body>
    </View>
  );
}
