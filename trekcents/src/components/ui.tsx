import { errorMessage } from '../i18n';
// Shared V2 building blocks (spec 2.5): ≥48 dp targets, text that scales
// with the OS font setting (no fixed heights on text containers), and
// layouts that wrap at 320 dp instead of scrolling sideways.
import React, { forwardRef, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { RADIUS, TOUCH, type as fontSize, useTheme } from '../theme';

type Tone = 'primary' | 'secondary' | 'danger' | 'quiet';

export function Button({
  title,
  onPress,
  tone = 'primary',
  busy,
  disabled,
  accessibilityHint,
  testID,
  style,
}: {
  title: string;
  onPress: () => void;
  tone?: Tone;
  busy?: boolean; // duplicate prevention while a save/request runs (spec 2.5)
  disabled?: boolean;
  accessibilityHint?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  const bg = { primary: t.accent, secondary: t.surface, danger: t.bad, quiet: 'transparent' }[tone];
  const fg = { primary: t.accentInk, secondary: t.ink, danger: t.badInk, quiet: t.accent }[tone];
  const inactive = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!inactive, busy: !!busy }}
      accessibilityHint={accessibilityHint}
      testID={testID}
      onPress={onPress}
      disabled={inactive}
      style={({ pressed }) => [
        {
          minHeight: TOUCH,
          minWidth: TOUCH,
          borderRadius: RADIUS,
          paddingHorizontal: 18,
          paddingVertical: 10,
          flexDirection: 'row',
          gap: 8,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: bg,
          borderWidth: tone === 'secondary' ? 1 : 0,
          borderColor: t.line,
          opacity: disabled ? 0.55 : pressed ? 0.85 : 1,
        },
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : null}
      <Text style={{ color: fg, fontSize: fontSize.body, fontWeight: '700', textAlign: 'center' }}>{title}</Text>
    </Pressable>
  );
}

export function Chip({
  label,
  selected,
  onPress,
  accessibilityLabel,
  testID,
}: {
  label: string;
  selected?: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: TOUCH,
        paddingHorizontal: 16,
        paddingVertical: 8,
        borderRadius: 999,
        borderWidth: selected ? 2 : 1,
        borderColor: selected ? t.violet : t.line,
        backgroundColor: selected ? t.violetSoft : t.surface,
        justifyContent: 'center',
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <Text style={{ color: selected ? t.violet : t.ink, fontSize: fontSize.body, fontWeight: selected ? '700' : '500' }}>
        {selected ? '✓ ' : ''}
        {label}
      </Text>
    </Pressable>
  );
}

// Chips wrap onto new lines; never a horizontal scroller (320 dp, spec 2.5).
export function ChipRow({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{children}</View>;
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return (
    <View
      style={[
        { backgroundColor: t.surface, borderColor: t.line, borderWidth: 1, borderRadius: 16, padding: 16, gap: 12 },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function Heading({ children, level = 2, style }: { children: ReactNode; level?: 1 | 2 | 3; style?: StyleProp<TextStyle> }) {
  const t = useTheme();
  const size = level === 1 ? fontSize.title : level === 2 ? fontSize.heading : fontSize.subheading;
  return (
    <Text accessibilityRole="header" style={[{ color: t.ink, fontSize: size, fontWeight: '800' }, style]}>
      {children}
    </Text>
  );
}

export function Body({
  children,
  muted,
  small,
  style,
  testID,
  selectable,
}: {
  children: ReactNode;
  muted?: boolean;
  small?: boolean;
  style?: StyleProp<TextStyle>;
  testID?: string;
  selectable?: boolean;
}) {
  const t = useTheme();
  return (
    <Text testID={testID} selectable={selectable} style={[{ color: muted ? t.ink2 : t.ink, fontSize: small ? fontSize.small : fontSize.body }, style]}>
      {children}
    </Text>
  );
}

// Label + input + the specific inline error under it (spec 2.5 validation).
export const Field = forwardRef<
  TextInput,
  TextInputProps & { label: string; error?: string | null; prefix?: string; testID?: string }
>(function Field({ label, error, prefix, style, ...input }, ref) {
  const t = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Text nativeID={`${input.testID}-label`} style={{ color: t.ink2, fontSize: fontSize.small, fontWeight: '700' }}>
        {label}
      </Text>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: TOUCH + 4,
          borderWidth: error ? 2 : 1,
          borderColor: error ? t.bad : t.line,
          borderRadius: RADIUS,
          backgroundColor: t.surface,
          paddingHorizontal: 14,
        }}
      >
        {prefix ? (
          <Text style={{ color: t.ink2, fontSize: fontSize.input, marginRight: 8 }} importantForAccessibility="no">
            {prefix}
          </Text>
        ) : null}
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          accessibilityHint={error ? errorMessage(error) : undefined}
          placeholderTextColor={t.ink3}
          style={[{ flex: 1, color: t.ink, fontSize: fontSize.input, paddingVertical: 10 }, style]}
          {...input}
        />
      </View>
      {error ? <ErrorText>{error}</ErrorText> : null}
    </View>
  );
});

export function ErrorText({ children, testID }: { children: ReactNode; testID?: string }) {
  const t = useTheme();
  return (
    <Text testID={testID} accessibilityLiveRegion="polite" accessibilityRole="alert" style={{ color: t.bad, fontSize: fontSize.small, fontWeight: '600' }}>
      ⚠ {typeof children === 'string' ? errorMessage(children) : children}
    </Text>
  );
}

export function Notice({ tone, children }: { tone: 'info' | 'warn' | 'bad' | 'good'; children: ReactNode }) {
  const t = useTheme();
  const [fg, bg] = {
    info: [t.violet, t.violetSoft],
    warn: [t.warn, t.warnBg],
    bad: [t.bad, t.badBg],
    good: [t.good, t.goodBg],
  }[tone];
  return (
    <View accessibilityLiveRegion="polite" style={{ backgroundColor: bg, borderRadius: 12, padding: 12, gap: 8 }}>
      {typeof children === 'string' ? <Text style={{ color: fg, fontSize: fontSize.small, fontWeight: '600' }}>{errorMessage(children)}</Text> : children}
    </View>
  );
}
