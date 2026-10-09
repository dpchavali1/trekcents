// Progressive disclosure for dashboard sections (spec 2.4).
import React, { useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { TOUCH, type as fontSize, leading, space, surfaceStyle, useTheme, weight } from '../theme';
import { animateNextLayout, useReduceMotion } from '../theme/motion';
import { Icon } from './Icon';

export function Collapsible({
  title,
  summary,
  initiallyOpen = false,
  children,
  testID,
}: {
  title: string;
  summary?: string; // shown next to the title while closed
  initiallyOpen?: boolean;
  children: ReactNode;
  testID?: string;
}) {
  const t = useTheme();
  const reduce = useReduceMotion();
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <View style={surfaceStyle(t)}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={summary ? `${title}, ${summary}` : title}
        onPress={() => {
          animateNextLayout(reduce);
          setOpen((o) => !o);
        }}
        testID={testID}
        style={({ pressed }) => ({
          minHeight: TOUCH + 8,
          paddingHorizontal: space.lg,
          paddingVertical: space.md,
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.md,
          opacity: pressed ? 0.85 : 1,
        })}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text accessibilityRole="header" style={{ color: t.ink, fontSize: fontSize.subheading, lineHeight: leading.subheading, fontWeight: weight.bold }}>
            {title}
          </Text>
          {summary && !open ? <Text style={{ color: t.ink2, fontSize: fontSize.small, lineHeight: leading.small }}>{summary}</Text> : null}
        </View>
        <View style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}>
          <Icon name="chevronDown" color={t.ink2} />
        </View>
      </Pressable>
      {open ? <View style={{ paddingHorizontal: space.lg, paddingBottom: space.lg, gap: 10 }}>{children}</View> : null}
    </View>
  );
}
