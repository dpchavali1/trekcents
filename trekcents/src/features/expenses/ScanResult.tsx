import { tr } from '../../i18n/index';
// Shown after "Scan bill": the total read off the photo, and the choice to keep the photo or not. The photo is only
// stored (resized, uploaded with the expense) if the user attaches it; declining discards the local copy.
import React from 'react';
import { View } from 'react-native';
import { Body, Button, Notice } from '../../components/ui';
import { formatMoney, minorToDecimalString } from '../../domain/money';
import type { BillCheck } from './useBillTotal';
import { space } from '../../theme';

export function ScanResult({ check, currency, onChoose }: {
  check: BillCheck;
  currency: string;
  /** The user's choice: the amount to fill in (null = leave the field alone), whether to keep the photo, and the total as shown. */
  onChoose: (amountText: string | null, keep: boolean, total: string | null) => void;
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
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {total ? <Button title={tr("Use {0} and keep photo", [total])} onPress={() => onChoose(amount, true, total)} testID="scan-use-attach" /> : <Button title={tr("Keep photo")} onPress={() => onChoose(null, true, total)} testID="scan-attach" />}
        {total ? <Button title={tr("Use {0} only", [total])} tone="secondary" onPress={() => onChoose(amount, false, total)} testID="scan-use-only" /> : null}
        <Button title={tr("Discard photo")} tone="quiet" onPress={() => onChoose(null, false, total)} testID="scan-discard" />
      </View>
    </Notice>
  );
}
