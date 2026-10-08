// Searchable currency list (spec 3.1, 5.1): pinned codes first, search by
// ISO code, English name or a common alias. Used for "Paid in another
// currency" and for a new group's currency.
import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { Body, Field } from '../../components/ui';
import { allCurrencyCodes, PINNED_CURRENCIES } from '../../domain/currencies';
import { CURRENCY_NAMES, searchCurrencies } from '../../domain/currencyNames';
import { formatMoneyCode } from '../../domain/money';
import { TOUCH, type as fontSize, useTheme } from '../../theme';

const CODES = allCurrencyCodes();

export function CurrencySheet({
  visible,
  title,
  selected,
  note,
  onPick,
  onClose,
  testID = 'currency-sheet',
}: {
  visible: boolean;
  title: string;
  selected: string;
  note?: string;
  onPick: (code: string) => void;
  onClose: () => void;
  testID?: string;
}) {
  const t = useTheme();
  const [query, setQuery] = useState('');
  const codes = searchCurrencies(query, CODES, PINNED_CURRENCIES);
  const close = () => {
    setQuery('');
    onClose();
  };
  return (
    <Sheet visible={visible} title={title} onClose={close} testID={testID}>
      {note ? <Body small muted>{note}</Body> : null}
      <Field
        label="Search currencies"
        value={query}
        onChangeText={setQuery}
        placeholder="USD, dollar, dirham…"
        autoCorrect={false}
        autoCapitalize="none"
        testID={`${testID}-search`}
      />
      {codes.length ? null : <Body muted>{`No currency matches “${query.trim()}”.`}</Body>}
      <View>
        {codes.map((code) => (
          <Pressable
            key={code}
            accessibilityRole="button"
            accessibilityState={{ selected: code === selected }}
            accessibilityLabel={`${code}, ${CURRENCY_NAMES[code] ?? code}`}
            onPress={() => {
              onPick(code);
              close();
            }}
            testID={`${testID}-${code}`}
            style={{ minHeight: TOUCH, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: t.line, gap: 2 }}
          >
            <Text style={{ color: code === selected ? t.violet : t.ink, fontSize: fontSize.body, fontWeight: '700' }}>
              {`${code === selected ? '✓ ' : ''}${code} · ${CURRENCY_NAMES[code] ?? code}`}
            </Text>
            {/* Example amount: shows the decimals this currency uses. */}
            <Text style={{ color: t.ink2, fontSize: fontSize.small }}>{formatMoneyCode(123456, code)}</Text>
          </Pressable>
        ))}
      </View>
    </Sheet>
  );
}
