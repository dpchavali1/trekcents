import { tr, useLanguage } from '../../i18n/index';
// "Needs your attention" (design review 2026-11-11 H2): what used to be a stack of notices above the balance, as one card
// under the balance and "Your next payment". Items keep their own buttons; the most urgent come first and the rest fold.
import React, { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { Button, Card, Heading } from '../../components/ui';
import { space, useTheme } from '../../theme';

export interface AttentionItem { key: string; node: ReactNode }

// Shown before "Show all": enough for the usual one or two things without pushing the expenses far down.
const FOLDED = 2;

export function NeedsAttention({ items }: { items: readonly AttentionItem[] }) {
  useLanguage();
  const t = useTheme();
  const [expanded, setExpanded] = useState(false);
  if (!items.length) return null;
  const shown = expanded ? items : items.slice(0, FOLDED);
  return (
    <Card>
      <View style={{ gap: space.md }} testID="needs-attention">
        <Heading level={3}>{tr("Needs your attention ({0})", [items.length])}</Heading>
        {shown.map((item, i) => (
          <View key={item.key} style={{ gap: space.sm, paddingTop: i ? space.md : 0, borderTopWidth: i ? 1 : 0, borderTopColor: t.line }}>
            {item.node}
          </View>
        ))}
        {items.length > FOLDED ? (
          <Button
            title={expanded ? tr("Show fewer") : tr("Show all ({0})", [items.length])}
            tone="quiet" size="sm" onPress={() => setExpanded((v) => !v)} testID="needs-attention-toggle"
          />
        ) : null}
      </View>
    </Card>
  );
}
