import { tr } from '../../i18n/index';
// Warn-only note under the Amount field: the bill's total differs from what was typed. Never blocks Save.
import React from 'react';
import { View } from 'react-native';
import { Body, Button, Notice } from '../../components/ui';
import { looksTransposed } from '../../domain/receiptTotal';
import { formatMoney, minorToDecimalString, parseAmountToMinor } from '../../domain/money';
import type { BillCheck } from './useBillTotal';
import { space } from '../../theme';

export function BillTotalNote({ check, amountText, currency, canUse, onUse }: { check: BillCheck; amountText: string; currency: string; canUse: boolean; onUse: (amountText: string) => void }) {
  if (check.checking) return <Body small muted>{tr("Checking the bill…")}</Body>;
  const typed = parseAmountToMinor(amountText, currency);
  if (check.minor === null || !typed.ok) return null;
  // One quiet line on a match, not a banner: it names the total the check found, and that agrees with what was typed.
  if (typed.value === check.minor) return <Body small muted testID="bill-total-match">{tr("Receipt total found: {0} ✓", [formatMoney(check.minor, currency)])}</Body>;
  const bill = formatMoney(check.minor, currency);
  return (
    <Notice tone="warn">
      <Body small>
        {tr("The bill looks like {0}; you entered {1}.", [bill, formatMoney(typed.value, currency)])}
        {looksTransposed(typed.value, check.minor) ? ` ${tr("The digits look swapped.")}` : ''}
      </Body>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {canUse ? <Button title={tr("Use {0}", [bill])} tone="secondary" onPress={() => onUse(minorToDecimalString(check.minor!, currency))} testID="bill-total-use" /> : null}
        <Button title={tr("Keep mine")} tone="secondary" onPress={check.onKeep} testID="bill-total-keep" />
      </View>
    </Notice>
  );
}
