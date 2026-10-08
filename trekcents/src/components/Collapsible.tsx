// Progressive disclosure for dashboard sections (spec 2.4).
import React, { useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { TOUCH, type as fontSize, useTheme } from '../theme';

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
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <View style={{ backgroundColor: t.surface, borderColor: t.line, borderWidth: 1, borderRadius: 16 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={summary ? `${title}, ${summary}` : title}
        onPress={() => setOpen((o) => !o)}
        testID={testID}
        style={{ minHeight: TOUCH + 8, paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 12 }}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text accessibilityRole="header" style={{ color: t.ink, fontSize: fontSize.subheading, fontWeight: '700' }}>
            {title}
          </Text>
          {summary && !open ? <Text style={{ color: t.ink2, fontSize: fontSize.small }}>{summary}</Text> : null}
        </View>
        <Text style={{ color: t.accent, fontSize: fontSize.body, fontWeight: '800' }} importantForAccessibility="no">
          {open ? '▲' : '▼'}
        </Text>
      </Pressable>
      {open ? <View style={{ paddingHorizontal: 16, paddingBottom: 16, gap: 10 }}>{children}</View> : null}
    </View>
  );
}
