import React from 'react';
import { Pressable, View } from 'react-native';
import { Body } from '../../components/ui';
import { tr } from '../../i18n';
import { space, useTheme, radius } from '../../theme';
import type { DuplicateLevel } from '../../share/duplicate';
import type { SharedExpenseCandidate } from '../../share/parser';

// One checkbox row per transaction found in a shared screenshot or text. Nothing is selected by default.
export function MultiShareList({
  items,
  checked,
  added,
  duplicates,
  onToggle,
}: {
  items: readonly SharedExpenseCandidate[];
  checked: ReadonlySet<number>;
  added: ReadonlySet<number>;
  duplicates: readonly (DuplicateLevel | null)[];
  onToggle: (index: number) => void;
}) {
  const t = useTheme();
  return (
    <View style={{ gap: space.sm }} testID="share-multi-list">
      {items.map((item, i) => {
        const done = added.has(i);
        const on = checked.has(i);
        const dup = duplicates[i];
        const amount = item.currencyCode ? `${item.currencyCode} ${item.amountText}` : `${item.amountText}`;
        const name = item.merchant ?? tr("No merchant found");
        const note = done
          ? tr("Added")
          : dup === 'EXACT' ? tr("Very likely already in this group")
            : dup ? tr("May already be in this group")
              : null;
        return (
          <Pressable
            key={item.candidateId}
            onPress={() => !done && onToggle(i)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on || done, disabled: done }}
            accessibilityLabel={`${name}, ${amount}${item.transactionDate ? `, ${item.transactionDate}` : ''}${note ? `, ${note}` : ''}`}
            testID={`share-multi-item-${i}`}
            style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56, padding: space.sm, borderRadius: radius.md, borderWidth: 1, borderColor: on ? t.accent : t.line, opacity: done ? 0.6 : 1 }}
          >
            <View
              style={{ width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: on || done ? t.accent : t.lineStrong, backgroundColor: on || done ? t.accent : 'transparent', alignItems: 'center', justifyContent: 'center' }}
            >
              {on || done ? <Body small style={{ color: t.bg }}>{'✓'}</Body> : null}
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Body>{`${name} · ${amount}`}</Body>
              {item.transactionDate ? <Body small muted>{item.transactionDate}</Body> : null}
              {note ? <Body small muted>{note}</Body> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}
