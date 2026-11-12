// Shown when the poller sees a group's member count rise (someone redeemed an invite).
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '../../components/Icon';
import { tr } from '../../i18n';
import { GUTTER, type as fontSize, useTheme, space, radius, TOUCH } from '../../theme';

export function JoinBanner({ groupName, onOpen, onDismiss }: { groupName: string; onOpen: () => void; onDismiss: () => void }) {
  const t = useTheme();
  const top = useSafeAreaInsets().top;
  return (
    <View accessibilityLiveRegion="polite" testID="join-banner"
      style={{ position: 'absolute', top: top + space.sm, left: GUTTER, right: GUTTER, backgroundColor: t.goodBg, borderRadius: radius.md, padding: space.md, flexDirection: 'row', alignItems: 'center', gap: space.md }}>
      <Pressable accessibilityRole="button" onPress={onOpen} style={{ flex: 1, minHeight: TOUCH, justifyContent: 'center' }}>
        <Text style={{ color: t.good, fontSize: fontSize.body, fontWeight: '700' }}>{tr('Someone joined “{0}”', [groupName])}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={tr('Dismiss')} onPress={onDismiss} style={{ minHeight: TOUCH, minWidth: TOUCH, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="close" color={t.good} />
      </Pressable>
    </View>
  );
}
