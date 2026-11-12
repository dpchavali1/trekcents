import { tr, locale } from '../../i18n/index';
// Searchable currency list (spec 3.1, 5.1): pinned codes first, search by
// ISO code, English name or a common alias. Used for "Paid in another
// currency" and for a new group's currency.
import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Icon } from '../../components/Icon';
import { Sheet } from '../../components/Sheet';
import { Body, Field } from '../../components/ui';
import { allCurrencyCodes, PINNED_CURRENCIES } from '../../domain/currencies';
import { CURRENCY_NAMES, searchCurrencies } from '../../domain/currencyNames';
import { formatMoneyCode } from '../../i18n/money';
import { TOUCH, type as fontSize, useTheme, space } from '../../theme';

const CODES = allCurrencyCodes();
const currencyName = (code: string) => locale() === 'en-IN' ? CURRENCY_NAMES[code] ?? code : typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames([locale()], { type: 'currency' }).of(code) ?? code : code;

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
  const matches = searchCurrencies(query, CODES, PINNED_CURRENCIES);
  const localizedMatches = query.trim() ? CODES.filter(code => currencyName(code).toLocaleLowerCase(locale()).includes(query.trim().toLocaleLowerCase(locale()))) : [];
  const codes = [...new Set([...matches, ...localizedMatches])];
  const close = () => {
    setQuery('');
    onClose();
  };
  return (
    <Sheet visible={visible} title={title} onClose={close} testID={testID}>
      {note ? <Body small muted>{note}</Body> : null}
      <Field
        label={tr("Search currencies")}
        value={query}
        onChangeText={setQuery}
        placeholder={tr("USD, dollar, dirham…")}
        autoCorrect={false}
        autoCapitalize="none"
        testID={`${testID}-search`}
      />
      {codes.length ? null : <Body muted>{tr("No currency matches “{0}”.", [query.trim()])}</Body>}
      <View>
        {codes.map((code) => (
          <Pressable
            key={code}
            accessibilityRole="button"
            accessibilityState={{ selected: code === selected }}
            accessibilityLabel={`${code}, ${currencyName(code)}`}
            onPress={() => {
              onPick(code);
              close();
            }}
            testID={`${testID}-${code}`}
            style={{ minHeight: TOUCH, paddingVertical: space.sm, borderBottomWidth: 1, borderBottomColor: t.line, gap: 2 }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              {code === selected ? <Icon name="check" size={18} color={t.accent} strokeWidth={2.4} /> : null}
              <Text style={{ flexShrink: 1, color: code === selected ? t.accent : t.ink, fontSize: fontSize.body, fontWeight: '700' }}>
                {`${code} · ${currencyName(code)}`}
              </Text>
            </View>
            {/* Example amount: shows the decimals this currency uses. */}
            <Text style={{ color: t.ink2, fontSize: fontSize.small }}>{formatMoneyCode(123456, code)}</Text>
          </Pressable>
        ))}
      </View>
    </Sheet>
  );
}
