import { tr } from '../../i18n/index';
// Shown after "Scan bill": the total read off the photo, and the choice to keep the photo or not. The photo is only
// stored (resized, uploaded with the expense) if the user attaches it; declining discards the local copy.
// When the bill's items can be read, they are listed, all ticked: unticking an item leaves it (and its share of
// tax, service and tip) out of the amount. Item names stay on this screen; only the amount is used.
import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Body, Button, Notice } from '../../components/ui';
import { Icon } from '../../components/Icon';
import { formatMoney, minorToDecimalString } from '../../domain/money';
import type { ParsedReceipt } from '../../share/receiptItems';
import { draftFromReceipt, itemLabel, pickedCharges, pickedTotalMinor, type ItemDraft } from './itemizeForm';
import type { BillItems } from './useBillItems';
import type { BillCheck } from './useBillTotal';
import { radius, space, type as fontSize, useTheme, weight } from '../../theme';
import { animateNextLayout, useReduceMotion } from '../../theme/motion';

export function ScanResult({ check, currency, items = { state: 'none' }, onChoose, onItemize }: {
  check: BillCheck;
  currency: string;
  items?: BillItems;
  /** The user's choice: the amount to fill in (null = leave the field alone), whether to keep the photo, and the total as shown. */
  onChoose: (amountText: string | null, keep: boolean, total: string | null) => void;
  /** "Who had what?": the ticked items as a By item draft, the amount for them and that amount as shown. Keeps the photo. */
  onItemize?: (draft: ItemDraft, amountText: string, total: string) => void;
}) {
  if (check.checking) {
    const p = check.progress;
    return (
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm }}>
        <Body small muted testID="scan-checking">
          {p?.phase === 'band' ? tr("Reading the bill… part {0} of {1}", [String(p.index), String(p.count)]) : tr("Reading the bill…")}
        </Body>
        {check.onCancel ? <Button title={tr("Stop reading")} tone="quiet" size="sm" onPress={check.onCancel} testID="scan-cancel" /> : null}
      </View>
    );
  }
  if (check.minor !== null && items.state === 'found') {
    return <PickItems check={check} currency={currency} receipt={items.receipt} onChoose={onChoose} onItemize={onItemize} />;
  }
  const total = check.minor === null ? null : formatMoney(check.minor, currency);
  const amount = check.minor === null ? null : minorToDecimalString(check.minor, currency);
  return (
    <Notice tone="info">
      <Body small>
        {total
          ? check.guessed
            ? tr("Possible amount: {0}. No total that adds up was found, so check it against the bill.", [total])
            : tr("Bill total: {0}", [total])
          : check.cancelled
            ? tr("Stopped reading. You can still type the total and keep the photo.")
            : check.busy
              ? tr("Another read is still finishing. Try again in a moment.")
              : tr("Couldn't find a total on that bill. You can still type it and keep the photo.")}
      </Body>
      {total && items.state === 'reading' ? <Body small muted testID="scan-items-reading">{tr("Looking for the items on the bill…")}</Body> : null}
      {total && items.state === 'partial' ? (
        <Body small muted testID="scan-items-partial">{tr("Couldn't read every item on this bill, so only the total is shown. To leave items out, type the amount.")}</Body>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {total ? <Button title={tr("Use {0} and keep photo", [total])} onPress={() => onChoose(amount, true, total)} testID="scan-use-attach" /> : <Button title={tr("Keep photo")} onPress={() => onChoose(null, true, total)} testID="scan-attach" />}
        {total ? <Button title={tr("Use {0} only", [total])} tone="secondary" onPress={() => onChoose(amount, false, total)} testID="scan-use-only" /> : null}
        <Button title={tr("Discard photo")} tone="quiet" onPress={() => onChoose(null, false, total)} testID="scan-discard" />
      </View>
    </Notice>
  );
}

// A long bill (a grocery run) shows this many items until "Show all": the total and the buttons stay close.
export const FOLDED_ITEMS = 8;

function PickItems({ check, currency, receipt, onChoose, onItemize }: {
  check: BillCheck;
  currency: string;
  receipt: ParsedReceipt;
  onChoose: (amountText: string | null, keep: boolean, total: string | null) => void;
  onItemize?: (draft: ItemDraft, amountText: string, total: string) => void;
}) {
  const t = useTheme();
  const reduceMotion = useReduceMotion();
  const [picked, setPicked] = useState<boolean[]>(() => receipt.items.map(() => true));
  const [open, setOpen] = useState(false);
  // Another bill read: start again with every item ticked and the list folded.
  const [shown, setShown] = useState(receipt);
  if (shown !== receipt) {
    setShown(receipt);
    setPicked(receipt.items.map(() => true));
    setOpen(false);
  }
  const n = receipt.items.length;
  const count = picked.filter(Boolean).length;
  const all = count === n;
  // Every item: the bill's own total, unless that was only a guess.
  const minor = all && !check.guessed && check.minor !== null ? check.minor : pickedTotalMinor(receipt, picked);
  const total = formatMoney(minor, currency);
  const amount = minorToDecimalString(minor, currency);
  const c = pickedCharges(receipt, picked);
  const charges = c.TAX + c.SERVICE + c.TIP;
  const itemsMinor = receipt.items.reduce((s, i, k) => s + (picked[k] ? i.amountMinor : 0), 0);
  const readOff = receipt.mismatchMinor !== 0 || receipt.subtotalMismatchMinor !== 0;
  const folded = !open && n > FOLDED_ITEMS + 2;
  const visible = folded ? receipt.items.slice(0, FOLDED_ITEMS) : receipt.items;
  const set = (next: boolean[]) => {
    animateNextLayout(reduceMotion);
    setPicked(next);
  };
  const toggle = (k: number) => set(picked.map((v, i) => (i === k ? !v : v)));
  const strike = { color: t.ink2, textDecorationLine: 'line-through' as const };

  return (
    <View style={{ gap: space.md }} testID="scan-items">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <Icon name="receipt" size={18} color={t.accent} />
        <Body small muted style={{ flex: 1 }}>
          {tr("Bill total {0} · {1} items read", [formatMoney(check.minor ?? minor, currency), String(n)])}
        </Body>
      </View>
      <View style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm }}>
          <View style={{ flex: 1 }} accessible accessibilityRole="header">
            <Body style={{ fontWeight: weight.semibold }}>{tr("Which items are you sharing?")}</Body>
          </View>
          <Button
            title={all ? tr("Untick all") : tr("Tick all")}
            tone="quiet"
            size="sm"
            onPress={() => set(receipt.items.map(() => !all))}
            testID="scan-items-all"
          />
        </View>
        <Body small muted>{tr("Untick anything that isn't shared, like something only you had. Tax and tip go down with it.")}</Body>
      </View>
      <View style={{ gap: space.sm }}>
        {visible.map((item, k) => {
          const on = picked[k];
          const name = itemLabel(item);
          return (
            <Pressable
              key={k}
              onPress={() => toggle(k)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              accessibilityLabel={`${name}, ${formatMoney(item.amountMinor, currency)}`}
              testID={`scan-item-${k}`}
              style={({ pressed }) => ({
                flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52,
                paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md, borderWidth: 1,
                borderColor: on ? t.accent : t.line,
                backgroundColor: pressed ? t.surface2 : on ? t.accentSoft : t.surface,
              })}
            >
              <View style={{ width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: on ? t.accent : t.lineStrong, backgroundColor: on ? t.accent : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                {on ? <Icon name="check" size={16} color={t.accentInk} strokeWidth={3} /> : null}
              </View>
              <Body style={{ flex: 1, ...(on ? null : strike) }}>{name}</Body>
              <Body style={{ fontVariant: ['tabular-nums'], ...(on ? null : strike) }}>{minorToDecimalString(item.amountMinor, currency)}</Body>
            </Pressable>
          );
        })}
        {folded ? (
          <Button
            title={tr("Show all {0} items", [String(n)])}
            tone="quiet"
            size="sm"
            icon="chevronDown"
            onPress={() => { animateNextLayout(reduceMotion); setOpen(true); }}
            testID="scan-items-more"
          />
        ) : null}
      </View>
      {readOff ? <Notice tone="warn">{tr("Some lines may not have read correctly. Check the items and amount against the bill.")}</Notice> : null}
      <View style={{ gap: 6, padding: space.md, borderRadius: radius.md, backgroundColor: t.surface2 }} testID="scan-items-summary">
        {charges > 0 || c.DISCOUNT > 0 ? (
          <>
            <Line label={tr("Items")} value={formatMoney(itemsMinor, currency)} />
            {charges > 0 ? <Line label={tr("Tax, service and tip")} value={formatMoney(charges, currency)} testID="scan-items-charges" /> : null}
            {c.DISCOUNT > 0 ? <Line label={tr("Discount")} value={`−${formatMoney(c.DISCOUNT, currency)}`} testID="scan-items-discount" /> : null}
            <View style={{ height: 1, backgroundColor: t.line, marginVertical: 2 }} />
          </>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space.sm }}>
          <Body style={{ fontWeight: weight.semibold }}>
            {all ? tr("All {0} items", [String(n)]) : tr("{0} of {1} items", [String(count), String(n)])}
          </Body>
          <View accessibilityLiveRegion="polite">
            <Body style={{ fontWeight: weight.bold, fontSize: fontSize.subheading, fontVariant: ['tabular-nums'] }} testID="scan-items-total">{total}</Body>
          </View>
        </View>
      </View>
      {count === 0 ? (
        <Notice tone="warn">{tr("Tick at least one item, or discard the photo.")}</Notice>
      ) : (
        <View style={{ gap: space.sm }}>
          <Button title={tr("Use {0} and keep photo", [total])} onPress={() => onChoose(amount, true, total)} testID="scan-use-attach" />
          {onItemize ? (
            <Button
              title={tr("Who had what? Split item by item")}
              tone="secondary"
              icon="users"
              onPress={() => onItemize(draftFromReceipt(receipt, currency, picked), amount, total)}
              testID="scan-itemize"
            />
          ) : null}
          <Button title={tr("Use {0} only", [total])} tone={onItemize ? 'quiet' : 'secondary'} onPress={() => onChoose(amount, false, total)} testID="scan-use-only" />
        </View>
      )}
      <Button title={tr("Discard photo")} tone="quiet" onPress={() => onChoose(null, false, null)} testID="scan-discard" />
    </View>
  );
}

function Line({ label, value, testID }: { label: string; value: string; testID?: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm }} testID={testID}>
      <Body small muted>{label}</Body>
      <Body small style={{ fontVariant: ['tabular-nums'] }}>{value}</Body>
    </View>
  );
}
