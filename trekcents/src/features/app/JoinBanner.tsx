// Shown when the poller sees a group's member count rise (someone redeemed an invite).
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { tr } from '../../i18n';
import { GUTTER, type as fontSize, useTheme } from '../../theme';

export function JoinBanner({ groupName, onOpen, onDismiss }: { groupName: string; onOpen: () => void; onDismiss: () => void }) {
  const t = useTheme();
  const top = useSafeAreaInsets().top;
  return (
    <View accessibilityLiveRegion="polite" testID="join-banner"
      style={{ position: 'absolute', top: top + 8, left: GUTTER, right: GUTTER, backgroundColor: t.goodBg, borderRadius: 12, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Pressable accessibilityRole="button" onPress={onOpen} style={{ flex: 1, minHeight: 44, justifyContent: 'center' }}>
        <Text style={{ color: t.good, fontSize: fontSize.body, fontWeight: '700' }}>{tr('Someone joined “{0}”', [groupName])}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={tr('Dismiss')} onPress={onDismiss} style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: t.good, fontSize: fontSize.body, fontWeight: '700' }}>✕</Text>
      </Pressable>
    </View>
  );
}
