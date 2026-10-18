import { tr } from '../../i18n/index';
// Shown after "Scan bill": the total read off the photo, and the choice to keep the photo or not. The photo is only
// stored (resized, uploaded with the expense) if the user attaches it; declining discards the local copy.
import React from 'react';
import { View } from 'react-native';
import { Body, Button, Notice } from '../../components/ui';
import { formatMoney, minorToDecimalString } from '../../domain/money';
import type { BillCheck } from './useBillTotal';

export function ScanResult({ check, currency, onUse, onAttach, onDiscard }: {
  check: BillCheck;
  currency: string;
  /** Fill the amount field with the scanned total. */
  onUse: (amountText: string) => void;
  /** Keep the photo on this expense. */
  onAttach: () => void;
  onDiscard: () => void;
}) {
  if (check.checking) return <Body small muted testID="scan-checking">{tr("Reading the bill…")}</Body>;
  const total = check.minor === null ? null : formatMoney(check.minor, currency);
  const use = () => { if (check.minor !== null) onUse(minorToDecimalString(check.minor, currency)); };
  return (
    <Notice tone="info">
      <Body small>{total ? tr("Bill total: {0}", [total]) : tr("Couldn't find a total on that bill. You can still type it and keep the photo.")}</Body>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {total ? <Button title={tr("Use {0} and keep photo", [total])} onPress={() => { use(); onAttach(); }} testID="scan-use-attach" /> : <Button title={tr("Keep photo")} onPress={onAttach} testID="scan-attach" />}
        {total ? <Button title={tr("Use {0} only", [total])} tone="secondary" onPress={() => { use(); onDiscard(); }} testID="scan-use-only" /> : null}
        <Button title={tr("Discard photo")} tone="quiet" onPress={onDiscard} testID="scan-discard" />
      </View>
    </Notice>
  );
}
