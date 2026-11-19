import { tr } from '../../i18n/index';
// Shown after "Scan bill": the total read off the photo, and the choice to keep the photo or not. The photo is only
// stored (resized, uploaded with the expense) if the user attaches it; declining discards the local copy.
// When the bill's items can be read, they are listed, all ticked: unticking an item leaves it (and its share of
// tax, service and tip) out of the amount. Item names stay on this screen; only the amount is used.
import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Body, Button, Field, Notice } from '../../components/ui';
import { Icon } from '../../components/Icon';
import { formatMoney, minorToDecimalString, parseAmountToMinor } from '../../domain/money';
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

// A row as the user sees it: read off the bill, then perhaps renamed, repriced or added by hand.
interface Row { key: string; name: string; priceText: string; picked: boolean }

const rowsFrom = (r: ParsedReceipt, currency: string): Row[] =>
  r.items.map((i, k) => ({ key: `read-${k}`, name: itemLabel(i), priceText: minorToDecimalString(i.amountMinor, currency), picked: true }));

function priceOf(row: Row, currency: string): number | null {
  const p = parseAmountToMinor(row.priceText.trim(), currency);
  return p.ok && p.value > 0 ? p.value : null;
}

/**
 * The rows and the bill as one receipt for the shared sums (pickedTotalMinor, draftFromReceipt): the valid rows, then
 * what the bill total leaves unexplained as a "Rest of the bill" item, so all lines ticked is exactly the bill.
 */
export function receiptFromRows(rows: readonly Row[], restPicked: boolean, read: ParsedReceipt, billMinor: number, currency: string) {
  const valid = rows.flatMap((r) => {
    const amountMinor = priceOf(r, currency);
    return amountMinor === null ? [] : [{ row: r, amountMinor }];
  });
  const extras = read.extras.reduce((s, x) => s + x.amountMinor, 0);
  const restMinor = billMinor - valid.reduce((s, v) => s + v.amountMinor, 0) - extras;
  const items = valid.map((v) => ({ name: v.row.name.trim() || tr("Item"), quantity: 1, amountMinor: v.amountMinor }));
  const picked = valid.map((v) => v.row.picked);
  if (restMinor > 0) {
    items.push({ name: tr("Rest of the bill"), quantity: 1, amountMinor: restMinor });
    picked.push(restPicked);
  }
  const receipt: ParsedReceipt = {
    ...read, items, subtotalMinor: undefined, totalMinor: restMinor >= 0 ? billMinor : undefined,
    mismatchMinor: Math.min(restMinor, 0), subtotalMismatchMinor: 0,
  };
  return { receipt, picked, restMinor };
}

function PickItems({ check, currency, receipt, onChoose, onItemize }: {
  check: BillCheck;
  currency: string;
  receipt: ParsedReceipt;
  onChoose: (amountText: string | null, keep: boolean, total: string | null) => void;
  onItemize?: (draft: ItemDraft, amountText: string, total: string) => void;
}) {
  const t = useTheme();
  const reduceMotion = useReduceMotion();
  const [rows, setRows] = useState<Row[]>(() => rowsFrom(receipt, currency));
  const [restPicked, setRestPicked] = useState(true);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [added, setAdded] = useState(0);
  // Another bill read: start again from what was read, every line ticked and the list folded.
  const [shown, setShown] = useState(receipt);
  if (shown !== receipt) {
    setShown(receipt);
    setRows(rowsFrom(receipt, currency));
    setRestPicked(true);
    setOpen(false);
    setEditing(false);
  }
  const bill = check.minor ?? 0;
  const eff = receiptFromRows(rows, restPicked, receipt, bill, currency);
  const lines = eff.picked.length;
  const count = eff.picked.filter(Boolean).length;
  const all = count === lines;
  // Every line ticked and the items within the bill: the bill's own total, unless that was only a guess.
  const minor = all && eff.restMinor >= 0 && !check.guessed ? bill : pickedTotalMinor(eff.receipt, eff.picked);
  const total = formatMoney(minor, currency);
  const amount = minorToDecimalString(minor, currency);
  const c = pickedCharges(eff.receipt, eff.picked);
  const charges = c.TAX + c.SERVICE + c.TIP;
  const itemsMinor = eff.receipt.items.reduce((s, i, k) => s + (eff.picked[k] ? i.amountMinor : 0), 0);
  const invalid = rows.some((r) => priceOf(r, currency) === null);
  const folded = !editing && !open && rows.length > FOLDED_ITEMS + 2;
  const visible = folded ? rows.slice(0, FOLDED_ITEMS) : rows;
  const animate = () => animateNextLayout(reduceMotion);
  const update = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const setAll = (on: boolean) => { animate(); setRows((rs) => rs.map((r) => ({ ...r, picked: on }))); setRestPicked(on); };
  const addItem = () => {
    animate();
    setRows((rs) => [...rs, { key: `added-${added}`, name: '', priceText: '', picked: true }]);
    setAdded((n) => n + 1);
    setEditing(true);
  };
  const done = () => {
    animate();
    // Blank rows added by mistake go; a row with a name but no valid price keeps the editor open with its error.
    const kept = rows.filter((r) => r.name.trim() || r.priceText.trim());
    setRows(kept);
    if (kept.every((r) => priceOf(r, currency) !== null)) setEditing(false);
  };
  const strike = { color: t.ink2, textDecorationLine: 'line-through' as const };
  const rowStyle = (on: boolean) => ({ pressed }: { pressed: boolean }) => ({
    flexDirection: 'row' as const, alignItems: 'center' as const, gap: space.md, minHeight: 52,
    paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md, borderWidth: 1,
    borderColor: on ? t.accent : t.line,
    backgroundColor: pressed ? t.surface2 : on ? t.accentSoft : t.surface,
  });
  const box = (on: boolean) => (
    <View style={{ width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: on ? t.accent : t.lineStrong, backgroundColor: on ? t.accent : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
      {on ? <Icon name="check" size={16} color={t.accentInk} strokeWidth={3} /> : null}
    </View>
  );

  return (
    <View style={{ gap: space.md }} testID="scan-items">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <Icon name="receipt" size={18} color={t.accent} />
        <Body small muted style={{ flex: 1 }}>
          {tr("Bill total {0} · {1} items read", [formatMoney(bill, currency), String(receipt.items.length)])}
        </Body>
      </View>
      <View style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm }}>
          <View style={{ flex: 1 }} accessible accessibilityRole="header">
            <Body style={{ fontWeight: weight.semibold }}>{editing ? tr("Edit the items") : tr("Which items are you sharing?")}</Body>
          </View>
          {editing ? (
            <Button title={tr("Done")} tone="secondary" size="sm" onPress={done} testID="scan-items-done" />
          ) : (
            <>
              <Button title={tr("Edit")} tone="quiet" size="sm" onPress={() => { animate(); setEditing(true); }} testID="scan-items-edit" />
              <Button title={all ? tr("Untick all") : tr("Tick all")} tone="quiet" size="sm" onPress={() => setAll(!all)} testID="scan-items-all" />
            </>
          )}
        </View>
        <Body small muted>
          {editing
            ? tr("Fix a name or price, remove a line, or add one the scan missed.")
            : tr("Untick anything that isn't shared, like something only you had. Tax and tip go down with it.")}
        </Body>
      </View>
      <View style={{ gap: space.sm }}>
        {editing
          ? rows.map((row, k) => (
            <View key={row.key} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.sm }} testID={`scan-edit-${k}`}>
              <View style={{ flex: 1 }}>
                <Field
                  label={tr("Item")}
                  value={row.name}
                  onChangeText={(name) => update(row.key, { name })}
                  autoFocus={row.key.startsWith('added-') && !row.name && !row.priceText}
                  testID={`scan-edit-name-${k}`}
                />
              </View>
              <View style={{ width: 112 }}>
                <Field
                  label={tr("Price")}
                  value={row.priceText}
                  onChangeText={(priceText) => update(row.key, { priceText })}
                  keyboardType="decimal-pad"
                  error={row.priceText.trim() && priceOf(row, currency) === null ? tr("Check the price") : null}
                  testID={`scan-edit-price-${k}`}
                />
              </View>
              <Pressable
                onPress={() => { animate(); setRows((rs) => rs.filter((r) => r.key !== row.key)); }}
                accessibilityRole="button"
                accessibilityLabel={tr("Remove {0}", [row.name.trim() || tr("Item")])}
                hitSlop={8}
                style={{ marginTop: 34, width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}
                testID={`scan-edit-remove-${k}`}
              >
                <Icon name="close" size={20} color={t.ink2} />
              </Pressable>
            </View>
          ))
          : visible.map((row, k) => {
            const on = row.picked;
            const p = priceOf(row, currency);
            return (
              <Pressable
                key={row.key}
                onPress={() => { animate(); update(row.key, { picked: !on }); }}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${row.name}, ${p === null ? '' : formatMoney(p, currency)}`}
                testID={`scan-item-${k}`}
                style={rowStyle(on)}
              >
                {box(on)}
                <Body style={{ flex: 1, ...(on ? null : strike) }}>{row.name.trim() || tr("Item")}</Body>
                <Body style={{ fontVariant: ['tabular-nums'], ...(on ? null : strike) }}>{row.priceText}</Body>
              </Pressable>
            );
          })}
        {folded ? (
          <Button title={tr("Show all {0} items", [String(rows.length)])} tone="quiet" size="sm" icon="chevronDown" onPress={() => { animate(); setOpen(true); }} testID="scan-items-more" />
        ) : null}
        {!editing && eff.restMinor > 0 ? (
          <Pressable
            onPress={() => { animate(); setRestPicked(!restPicked); }}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: restPicked }}
            accessibilityLabel={`${tr("Rest of the bill")}, ${formatMoney(eff.restMinor, currency)}. ${tr("Lines the scan couldn't read as items")}`}
            testID="scan-item-rest"
            style={rowStyle(restPicked)}
          >
            {box(restPicked)}
            <View style={{ flex: 1 }}>
              <Body style={restPicked ? null : strike}>{tr("Rest of the bill")}</Body>
              <Body small muted>{tr("Lines the scan couldn't read as items")}</Body>
            </View>
            <Body style={{ fontVariant: ['tabular-nums'], ...(restPicked ? null : strike) }}>{minorToDecimalString(eff.restMinor, currency)}</Body>
          </Pressable>
        ) : null}
        <Button title={tr("Add item")} tone="quiet" size="sm" icon="plus" onPress={addItem} testID="scan-items-add" />
      </View>
      {eff.restMinor < 0 ? (
        <Notice tone="warn">{tr("These items add up to {0} more than the bill. Check the prices.", [formatMoney(-eff.restMinor, currency)])}</Notice>
      ) : null}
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
            {all ? tr("All {0} items", [String(lines)]) : tr("{0} of {1} items", [String(count), String(lines)])}
          </Body>
          <View accessibilityLiveRegion="polite">
            <Body style={{ fontWeight: weight.bold, fontSize: fontSize.subheading, fontVariant: ['tabular-nums'] }} testID="scan-items-total">{total}</Body>
          </View>
        </View>
      </View>
      {editing ? (
        invalid ? <Notice tone="warn">{tr("Fix the prices marked above, then tap Done.")}</Notice> : null
      ) : count === 0 ? (
        <Notice tone="warn">{tr("Tick at least one item, or discard the photo.")}</Notice>
      ) : (
        <View style={{ gap: space.sm }}>
          <Button title={tr("Use {0} and keep photo", [total])} onPress={() => onChoose(amount, true, total)} testID="scan-use-attach" />
          {onItemize ? (
            <Button
              title={tr("Who had what? Split item by item")}
              tone="secondary"
              icon="users"
              onPress={() => onItemize(draftFromReceipt(eff.receipt, currency, eff.picked), amount, total)}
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
