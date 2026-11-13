import { tr } from '../../i18n/index';
import React from 'react';
import { Animated, Pressable, Text, useWindowDimensions } from 'react-native';
import { Icon } from '../../components/Icon';
import { usePressScale } from '../../components/ui';
import { type as fontSize, GUTTER, leading, space, useFontScale, useTheme, weight } from '../../theme';

// Space a scrolling list leaves under its last row so the floating button never covers it (56dp button + its offset).
export const FAB_CLEARANCE = 104;

// Add expense in thumb reach: bottom-right, above the system bar, visible at any scroll depth. At very large text the
// label is dropped (not truncated) and the button is a 56dp circle; its accessibility label always says Add expense.
// Home and the group screen share it, so the main action looks and moves the same everywhere.
export function AddExpenseFab({ bottom, onPress, testID }: { bottom: number; onPress: () => void; testID: string }) {
  const t = useTheme();
  const { fontScale } = useWindowDimensions();
  const { effective } = useFontScale();
  const press = usePressScale();
  // The text people see is the phone's size times the app's (Settings > Text size).
  const iconOnly = fontScale * effective >= 1.6;
  return (
    <Animated.View style={{ position: 'absolute', right: GUTTER, bottom, transform: [{ scale: press.scale }] }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tr("Add expense")}
        onPress={onPress}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        testID={testID}
        style={({ pressed }) => ({
          minHeight: 56, minWidth: 56, borderRadius: 28, paddingHorizontal: iconOnly ? 0 : space.xl,
          flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm,
          backgroundColor: t.accent, opacity: pressed ? 0.9 : 1, borderWidth: 1, borderColor: t.line,
          elevation: 6, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 8, shadowOffset: { width: 0, height: 3 },
        })}
      >
        <Icon name="plus" size={24} color={t.accentInk} strokeWidth={2.4} />
        {iconOnly ? null : (
          <Text style={{ color: t.accentInk, fontSize: fontSize.body, lineHeight: leading.body, fontWeight: weight.semibold }}>{tr("Add expense")}</Text>
        )}
      </Pressable>
    </Animated.View>
  );
}
