import { errorMessage, tr } from '../i18n';
// Shared V2 building blocks (spec 2.5): ≥48 dp targets, text that scales
// with the OS font setting (no fixed heights on text containers), and
// layouts that wrap at 320 dp instead of scrolling sideways.
import React, { forwardRef, useRef, useState, type ReactNode } from 'react';
import { useReveal, type ViewInstance } from './keyboard';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputInstance,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { RADIUS, TOUCH, type as fontSize, leading, radius, space, surfaceStyle, useTheme, weight } from '../theme';
import { useReduceMotion } from '../theme/motion';
import { Icon, type IconName } from './Icon';

type Tone = 'primary' | 'secondary' | 'danger' | 'quiet';

// Shrinks slightly while pressed (skipped when the phone asks for less motion).
export function usePressScale() {
  const reduce = useReduceMotion();
  const [scale] = useState(() => new Animated.Value(1));
  const to = (value: number) => {
    if (reduce) return;
    Animated.spring(scale, { toValue: value, useNativeDriver: true, speed: 40, bounciness: 0 }).start();
  };
  return { scale, onPressIn: () => to(0.98), onPressOut: () => to(1) };
}

export function Button({
  title,
  onPress,
  tone = 'primary',
  size = 'md',
  icon,
  busy,
  disabled,
  accessibilityHint,
  accessibilityLabel,
  testID,
  style,
}: {
  title: string;
  onPress: () => void;
  tone?: Tone;
  size?: 'md' | 'sm';
  icon?: IconName;
  busy?: boolean; // duplicate prevention while a save/request runs (spec 2.5)
  disabled?: boolean;
  accessibilityHint?: string;
  accessibilityLabel?: string; // when the visible title alone would be ambiguous
  testID?: string;
  style?: StyleProp<ViewStyle>; // layout only (flexGrow, flexBasis…); applied to the outer wrapper
}) {
  const t = useTheme();
  const press = usePressScale();
  // Only primary (and danger) are filled; secondary is an outline so the one primary action stands out.
  const bg = { primary: t.accent, secondary: 'transparent', danger: t.bad, quiet: 'transparent' }[tone];
  const fg = { primary: t.accentInk, secondary: t.accent, danger: t.badInk, quiet: t.accent }[tone];
  const outlined = tone === 'secondary';
  const inactive = disabled || busy;
  const small = size === 'sm';
  return (
    <Animated.View style={[{ transform: [{ scale: press.scale }] }, style]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: !!inactive, busy: !!busy }}
        accessibilityHint={accessibilityHint}
        accessibilityLabel={accessibilityLabel}
        testID={testID}
        onPress={onPress}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        disabled={inactive}
        style={({ pressed }) => ({
          minHeight: TOUCH,
          minWidth: TOUCH,
          borderRadius: RADIUS,
          paddingHorizontal: small ? space.md : 18,
          paddingVertical: small ? space.sm : 10,
          flexDirection: 'row',
          gap: space.sm,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: outlined && pressed ? t.accentSoft : bg,
          borderWidth: outlined ? 1 : 0,
          borderColor: t.accent,
          opacity: disabled ? 0.55 : pressed && tone === 'quiet' ? 0.8 : 1,
        })}
      >
        {({ pressed }) => (
          <>
            {/* A darker fill while pressed on solid buttons. */}
            {pressed && (tone === 'primary' || tone === 'danger') ? (
              <View pointerEvents="none" style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderRadius: RADIUS, backgroundColor: 'rgba(0,0,0,0.14)' }} />
            ) : null}
            {busy ? <ActivityIndicator color={fg} /> : icon ? <Icon name={icon} size={small ? 18 : 20} color={fg} strokeWidth={2.2} /> : null}
            <Text style={{ color: fg, fontSize: small ? fontSize.small : fontSize.body, lineHeight: small ? leading.small : leading.body, fontWeight: weight.semibold, textAlign: 'center', flexShrink: 1 }}>{title}</Text>
          </>
        )}
      </Pressable>
    </Animated.View>
  );
}

// Round icon-only control; the label is for screen readers.
export function IconButton({
  icon,
  accessibilityLabel,
  onPress,
  color,
  testID,
}: {
  icon: IconName;
  accessibilityLabel: string;
  onPress: () => void;
  color?: string;
  testID?: string;
}) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      testID={testID}
      hitSlop={4}
      style={({ pressed }) => ({
        minWidth: TOUCH,
        minHeight: TOUCH,
        borderRadius: radius.pill,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? t.surface2 : 'transparent',
      })}
    >
      <Icon name={icon} color={color ?? t.ink2} />
    </Pressable>
  );
}

export function Chip({
  label,
  selected,
  icon,
  onPress,
  accessibilityLabel,
  testID,
}: {
  label: string;
  selected?: boolean;
  icon?: IconName; // shown before the label when not selected (the check replaces it)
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
        borderRadius: radius.pill,
        borderWidth: selected ? 2 : 1,
        borderColor: selected ? t.accent : t.line,
        backgroundColor: selected ? t.accentSoft : t.surface,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      {selected ? <Icon name="check" size={18} color={t.accent} strokeWidth={2.4} /> : icon ? <Icon name={icon} size={18} color={t.ink2} /> : null}
      <Text style={{ color: selected ? t.accent : t.ink, fontSize: fontSize.body, lineHeight: leading.body, fontWeight: selected ? weight.semibold : weight.medium }}>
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
  return <View style={[surfaceStyle(t), { padding: space.lg, gap: space.md }, style]}>{children}</View>;
}

export function Heading({ children, level = 2, style }: { children: ReactNode; level?: 1 | 2 | 3; style?: StyleProp<TextStyle> }) {
  const t = useTheme();
  const key = level === 1 ? 'title' : level === 2 ? 'heading' : 'subheading';
  return (
    <Text
      accessibilityRole="header"
      style={[{ color: t.ink, fontSize: fontSize[key], lineHeight: leading[key], fontWeight: weight.bold, letterSpacing: level === 1 ? -0.4 : -0.2 }, style]}
    >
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
    <Text
      testID={testID}
      selectable={selectable}
      style={[{ color: muted ? t.ink2 : t.ink, fontSize: small ? fontSize.small : fontSize.body, lineHeight: small ? leading.small : leading.body }, style]}
    >
      {children}
    </Text>
  );
}

// Label + input + the specific inline error under it (spec 2.5 validation).
export const Field = forwardRef<
  TextInputInstance,
  TextInputProps & { label: string; error?: string | null; /** A soft "check this" note: warns without blocking. Ignored while there is an error. */ hint?: string | null; prefix?: string; /** A control inside the box after the text, like a currency button. */ trailing?: ReactNode; testID?: string }
>(function Field({ label, error, hint, prefix, trailing, style, ...input }, ref) {
  const t = useTheme();
  const reveal = useReveal();
  const box = useRef<ViewInstance>(null);
  return (
    <View ref={box} style={{ gap: 6 }}>
      <Text nativeID={`${input.testID}-label`} style={{ color: t.ink2, fontSize: fontSize.small, lineHeight: leading.small, fontWeight: weight.semibold }}>
        {label}
      </Text>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: TOUCH + 4,
          borderWidth: error || hint ? 2 : 1,
          borderColor: error ? t.bad : hint ? t.warn : t.line,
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
          onFocus={(e) => { input.onFocus?.(e); reveal?.(box.current); }}
        />
        {trailing}
      </View>
      {error ? <ErrorText>{error}</ErrorText> : hint ? <Text style={{ color: t.warn, fontSize: fontSize.small, lineHeight: leading.small }}>{hint}</Text> : null}
    </View>
  );
});

export function ErrorText({ children, testID }: { children: ReactNode; testID?: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}>
      <View style={{ paddingTop: 1 }}>
        <Icon name="alert" size={18} color={t.bad} />
      </View>
      <Text
        testID={testID}
        accessibilityLiveRegion="polite"
        accessibilityRole="alert"
        style={{ flex: 1, color: t.bad, fontSize: fontSize.small, lineHeight: leading.small, fontWeight: weight.semibold }}
      >
        {typeof children === 'string' ? errorMessage(children) : children}
      </Text>
    </View>
  );
}

export function Notice({ tone, children }: { tone: 'info' | 'warn' | 'bad' | 'good'; children: ReactNode }) {
  const t = useTheme();
  const [fg, bg] = {
    info: [t.cyan, t.cyanSoft],
    warn: [t.warn, t.warnBg],
    bad: [t.bad, t.badBg],
    good: [t.good, t.goodBg],
  }[tone];
  return (
    <View accessibilityLiveRegion="polite" style={{ backgroundColor: bg, borderRadius: radius.md, padding: space.md, gap: space.sm }}>
      {typeof children === 'string' ? <Text style={{ color: fg, fontSize: fontSize.small, lineHeight: leading.small, fontWeight: weight.semibold }}>{errorMessage(children)}</Text> : children}
    </View>
  );
}

// Placeholder shapes while data is still being read, so the layout does not
// jump when it arrives. Static (no shimmer), so reduced motion needs nothing.
export function Skeleton({ rows = 3, testID }: { rows?: number; testID?: string }) {
  const t = useTheme();
  const bar = (width: `${number}%`, height: number) => <View style={{ width, height, borderRadius: radius.sm, backgroundColor: t.surface2 }} />;
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={tr("Loading…")} testID={testID} style={{ gap: space.md }}>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={[surfaceStyle(t), { padding: space.lg, gap: space.sm }]}>
          {bar(i % 2 ? '45%' : '60%', leading.body)}
          {bar('35%', leading.small)}
        </View>
      ))}
    </View>
  );
}

// A read that failed, with the way to run it again right where the data would be.
export function LoadError({ message, onRetry, testID }: { message: string; onRetry: () => void; testID?: string }) {
  return (
    <Notice tone="bad">
      <ErrorText testID={testID}>{message}</ErrorText>
      <View style={{ flexDirection: 'row' }}>
        <Button title={tr("Try again")} tone="secondary" size="sm" onPress={onRetry} testID={testID ? `${testID}-retry` : undefined} />
      </View>
    </Notice>
  );
}
