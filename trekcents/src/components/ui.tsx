import { errorMessage, tr } from '../i18n';
// Shared V2 building blocks (spec 2.5): ≥48 dp targets, text that scales
// with the OS font setting (no fixed heights on text containers), and
// layouts that wrap at 320 dp instead of scrolling sideways.
import React, { forwardRef, useEffect, useRef, useState, type ReactNode } from 'react';
import { useReveal, type ViewInstance } from './keyboard';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Pressable,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputInstance,
  type TextProps,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { RADIUS, TOUCH, type as fontSize, leading, radius, space, surfaceStyle, tabularNums, useFontScale, useTheme, weight } from '../theme';
import { useReduceMotion } from '../theme/motion';
import { Icon, type IconName } from './Icon';

/**
 * Speaks a status message with TalkBack/VoiceOver (WCAG 4.1.3). Use for results that appear without moving focus
 * (Copied, a toggle's new state, a notice that appears): a live region is not announced when it mounts already holding
 * its text on Android, and iOS has no live regions.
 */
// Text for the shared components: the phone's own text size is capped so it times the app size stays within
// MAX_TEXT_SCALE (a11y #6). Screens that use a raw `Text` keep the platform default.
function CText(props: TextProps) {
  const { cap } = useFontScale();
  return <Text maxFontSizeMultiplier={cap} {...props} />;
}

export function announce(message: string) {
  if (message) AccessibilityInfo.announceForAccessibility(message);
}

// `dangerQuiet`: an outline in the bad colour, for a destructive action that asks before it acts (Delete payment, Sign
// out); the filled `danger` is kept for the final confirm (ui #6).
type Tone = 'primary' | 'secondary' | 'danger' | 'dangerQuiet' | 'quiet';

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
  const bg = { primary: t.accent, secondary: 'transparent', danger: t.bad, dangerQuiet: 'transparent', quiet: 'transparent' }[tone];
  const fg = { primary: t.accentInk, secondary: t.accent, danger: t.badInk, dangerQuiet: t.bad, quiet: t.accent }[tone];
  const outlined = tone === 'secondary' || tone === 'dangerQuiet';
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
          paddingHorizontal: small ? space.md : space.lg,
          paddingVertical: space.sm,
          flexDirection: 'row',
          gap: space.sm,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: outlined && pressed ? (tone === 'dangerQuiet' ? t.badBg : t.accentSoft) : bg,
          borderWidth: outlined ? 1 : 0,
          borderColor: tone === 'dangerQuiet' ? t.bad : t.accent,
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
            <CText style={{ color: fg, fontSize: small ? fontSize.small : fontSize.body, lineHeight: small ? leading.small : leading.body, fontWeight: weight.semibold, textAlign: 'center', flexShrink: 1 }}>{title}</CText>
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
  dense,
  keepIcon,
}: {
  label: string;
  selected?: boolean;
  icon?: IconName; // shown before the label when not selected (the check replaces it, unless keepIcon)
  /** Keep `icon` (in the accent colour) when selected, for a chip whose "selected" means "needs you", not "chosen". */
  keepIcon?: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
  testID?: string;
  /** Tighter side padding, for an action row that should fit one line on a ~360dp phone. Height stays 48dp. */
  dense?: boolean;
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
        paddingHorizontal: dense ? space.md : space.lg,
        paddingVertical: space.sm,
        borderRadius: radius.pill,
        borderWidth: selected ? 2 : 1,
        borderColor: selected ? t.accent : t.lineStrong,
        backgroundColor: selected ? t.accentSoft : t.surface,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      {selected && keepIcon && icon ? <Icon name={icon} size={18} color={t.accent} strokeWidth={2.4} /> : selected ? <Icon name="check" size={18} color={t.accent} strokeWidth={2.4} /> : icon ? <Icon name={icon} size={18} color={t.ink2} /> : null}
      <CText style={{ flexShrink: 1, color: selected ? t.accent : t.ink, fontSize: fontSize.body, lineHeight: leading.body, fontWeight: selected ? weight.semibold : weight.medium }}>
        {label}
      </CText>
    </Pressable>
  );
}

// Chips wrap onto new lines; never a horizontal scroller (320 dp, spec 2.5).
export function ChipRow({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>{children}</View>;
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return <View style={[surfaceStyle(t), { padding: space.lg, gap: space.md }, style]}>{children}</View>;
}

// Settings-style grouped list: an optional small caps title over one bordered surface, rows split by hairlines.
export function ListGroup({ title, children }: { title?: string; children: ReactNode }) {
  const t = useTheme();
  const rows = React.Children.toArray(children).filter(Boolean);
  if (!rows.length) return null;
  return (
    <View style={{ gap: space.sm }}>
      {title ? (
        <CText accessibilityRole="header" style={{ color: t.ink3, fontSize: fontSize.small, lineHeight: leading.small, fontWeight: weight.semibold, letterSpacing: 0.6, textTransform: 'uppercase', paddingHorizontal: space.xs }}>
          {title}
        </CText>
      ) : null}
      <View style={{ borderWidth: 1, borderColor: t.line, borderRadius: radius.md, backgroundColor: t.surface, overflow: 'hidden' }}>
        {rows.map((row, i) => (
          <React.Fragment key={i}>
            {i > 0 ? <View style={{ height: 1, backgroundColor: t.line, marginLeft: space.lg }} /> : null}
            {row}
          </React.Fragment>
        ))}
      </View>
    </View>
  );
}

// One row of a ListGroup. With onPress it is a button that opens something (chevron); with `checked` it is a switch
// and the whole row toggles. `value` is the current setting, shown on the right and read out as the row's value.
export function ListRow({
  label,
  value,
  description,
  icon,
  onPress,
  checked,
  busy,
  tone = 'normal',
  testID,
}: {
  label: string;
  value?: string;
  description?: string;
  icon?: IconName;
  onPress?: () => void;
  checked?: boolean;
  busy?: boolean;
  tone?: 'normal' | 'danger';
  testID?: string;
}) {
  const t = useTheme();
  const isSwitch = checked !== undefined;
  const ink = tone === 'danger' ? t.bad : t.ink;
  return (
    <Pressable
      // Without onPress it is a read-only status line, not a disabled button.
      accessibilityRole={isSwitch ? 'switch' : onPress ? 'button' : 'text'}
      accessibilityLabel={label}
      accessibilityValue={value ? { text: value } : undefined}
      accessibilityHint={description}
      accessibilityState={isSwitch ? { checked, busy: !!busy, disabled: !!busy } : onPress ? { busy: !!busy, disabled: !!busy } : undefined}
      disabled={busy || !onPress}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => ({
        minHeight: TOUCH + 8,
        paddingHorizontal: space.lg,
        paddingVertical: space.md,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        backgroundColor: pressed ? t.surface2 : 'transparent',
      })}
    >
      {icon ? <Icon name={icon} size={22} color={tone === 'danger' ? t.bad : t.accent} /> : null}
      <View style={{ flex: 1, gap: 2 }}>
        <CText style={{ color: ink, fontSize: fontSize.body, lineHeight: leading.body, fontWeight: weight.medium }}>{label}</CText>
        {description ? <CText style={{ color: t.ink2, fontSize: fontSize.small, lineHeight: leading.small }}>{description}</CText> : null}
      </View>
      {value ? <CText style={{ color: t.ink2, fontSize: fontSize.body, lineHeight: leading.body, flexShrink: 1, maxWidth: '45%', textAlign: 'right' }}>{value}</CText> : null}
      {busy ? <ActivityIndicator color={t.accent} /> : isSwitch ? (
        // Drawn, not a native Switch: the row is the control, so the knob mirrors `checked` and never toggles on its own.
        <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={{ width: 46, height: 28, borderRadius: 14, padding: 3, backgroundColor: checked ? t.accent : t.lineStrong, alignItems: checked ? 'flex-end' : 'flex-start' }}>
          <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: '#FFFFFF', shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 1, shadowOffset: { width: 0, height: 1 }, elevation: 1 }} />
        </View>
      ) : onPress ? <Icon name="chevronRight" size={20} color={t.ink3} /> : null}
    </Pressable>
  );
}

export function Heading({ children, level = 2, style }: { children: ReactNode; level?: 1 | 2 | 3; style?: StyleProp<TextStyle> }) {
  const t = useTheme();
  const key = level === 1 ? 'title' : level === 2 ? 'heading' : 'subheading';
  return (
    <CText
      accessibilityRole="header"
      style={[{ color: t.ink, fontSize: fontSize[key], lineHeight: leading[key], fontWeight: weight.bold, letterSpacing: level === 1 ? -0.4 : -0.2 }, style]}
    >
      {children}
    </CText>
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
    <CText
      testID={testID}
      selectable={selectable}
      style={[{ color: muted ? t.ink2 : t.ink, fontSize: small ? fontSize.small : fontSize.body, lineHeight: small ? leading.small : leading.body }, style]}
    >
      {children}
    </CText>
  );
}

// What a hidden amount shows (Home's "Hide amounts"); screen readers hear "Amounts hidden" instead.
export const HIDDEN_AMOUNT = '••••';

/**
 * A money amount: tabular digits, one line that shrinks to fit (never wraps mid-number), sizes from the Text size
 * scale. `hidden` shows bullets and is read as "Amounts hidden". `tone` colours it; an `icon` goes before it.
 * `title` is a screen's main number and `heading` a sheet's (both heaviest weight, as in HomeSummary); `body` sits in rows.
 */
export function Amount({
  children,
  size = 'body',
  tone,
  icon,
  hidden,
  testID,
  style,
}: {
  children: string;
  size?: 'title' | 'heading' | 'body';
  tone?: 'good' | 'bad' | 'muted';
  icon?: IconName;
  hidden?: boolean;
  testID?: string;
  style?: StyleProp<TextStyle>;
}) {
  const t = useTheme();
  const key = size;
  const color = tone === 'good' ? t.good : tone === 'bad' ? t.bad : tone === 'muted' ? t.ink2 : t.ink;
  const heavy = size === 'body' ? weight.semibold : weight.hero;
  const text = (
    <CText
      testID={testID}
      accessibilityLabel={hidden ? tr("Amounts hidden") : undefined}
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.7}
      style={[{ color, fontSize: fontSize[key], lineHeight: leading[key], fontWeight: heavy, letterSpacing: size === 'body' ? 0 : -0.3, flexShrink: 1 }, tabularNums, style]}
    >
      {hidden ? HIDDEN_AMOUNT : children}
    </CText>
  );
  if (!icon) return text;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
      <Icon name={icon} size={size === 'body' ? 16 : 20} color={color} />
      {text}
    </View>
  );
}

// The one label style over a form field, chip group or row: small, semibold, secondary ink, no colon (ui.md #12).
export function FieldLabel({ children, nativeID, style }: { children: ReactNode; nativeID?: string; style?: StyleProp<TextStyle> }) {
  const t = useTheme();
  return (
    <CText nativeID={nativeID} style={[{ color: t.ink2, fontSize: fontSize.small, lineHeight: leading.small, fontWeight: weight.semibold }, style]}>
      {children}
    </CText>
  );
}

// "Back" at the top-left of a full screen (Paste, Inbox), where the thumb expects it; 48dp target.
export function BackRow({ onPress, label, testID }: { onPress: () => void; label?: string; testID?: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginLeft: -space.sm }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label ?? tr("Back")}
        onPress={onPress}
        testID={testID}
        style={({ pressed }) => ({ minWidth: TOUCH, minHeight: TOUCH, paddingRight: space.sm, flexDirection: 'row', alignItems: 'center', opacity: pressed ? 0.7 : 1 })}
      >
        <Icon name="chevronLeft" color={t.accent} />
        <CText style={{ color: t.accent, fontSize: fontSize.body, lineHeight: leading.body, fontWeight: weight.semibold }}>{tr("Back")}</CText>
      </Pressable>
    </View>
  );
}

// A section's title inside a sheet or card ("By group", "Account"): the label look, read as a heading.
export function SectionLabel({ children, testID }: { children: ReactNode; testID?: string }) {
  const t = useTheme();
  return (
    <CText accessibilityRole="header" testID={testID} style={{ color: t.ink2, fontSize: fontSize.small, lineHeight: leading.small, fontWeight: weight.semibold }}>
      {children}
    </CText>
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
      <FieldLabel nativeID={`${input.testID}-label`}>{label}</FieldLabel>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: TOUCH + 4,
          borderWidth: error || hint ? 2 : 1,
          borderColor: error ? t.bad : hint ? t.warn : t.lineStrong,
          borderRadius: RADIUS,
          backgroundColor: t.surface,
          paddingHorizontal: 14,
        }}
      >
        {prefix ? (
          <CText style={{ color: t.ink2, fontSize: fontSize.input, marginRight: space.sm }} importantForAccessibility="no">
            {prefix}
          </CText>
        ) : null}
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          accessibilityHint={error ? errorMessage(error) : hint ?? undefined}
          placeholderTextColor={t.ink3}
          style={[{ flex: 1, color: t.ink, fontSize: fontSize.input, paddingVertical: 10 }, style]}
          {...input}
          onFocus={(e) => { input.onFocus?.(e); reveal?.(box.current); }}
        />
        {trailing}
      </View>
      {error ? <ErrorText>{error}</ErrorText> : hint ? <CText accessibilityLiveRegion="polite" style={{ color: t.warn, fontSize: fontSize.small, lineHeight: leading.small }}>{hint}</CText> : null}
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
      <CText
        testID={testID}
        accessibilityLiveRegion="polite"
        accessibilityRole="alert"
        style={{ flex: 1, color: t.bad, fontSize: fontSize.small, lineHeight: leading.small, fontWeight: weight.semibold }}
      >
        {typeof children === 'string' ? errorMessage(children) : children}
      </CText>
    </View>
  );
}

// `announce`: speak this when the notice appears or its text changes (for notices that appear as the result of
// something, not ones that are part of the screen from the start).
export function Notice({ tone, children, announce: spoken }: { tone: 'info' | 'warn' | 'bad' | 'good'; children: ReactNode; announce?: string }) {
  const t = useTheme();
  useEffect(() => { if (spoken) announce(spoken); }, [spoken]);
  const [fg, bg] = {
    info: [t.cyan, t.cyanSoft],
    warn: [t.warn, t.warnBg],
    bad: [t.bad, t.badBg],
    good: [t.good, t.goodBg],
  }[tone];
  // ui #5: a tone icon, so the meaning is not carried by colour alone. Decorative: the text says it.
  const icon: IconName = tone === 'good' ? 'check' : tone === 'info' ? 'info' : 'alert';
  return (
    <View accessibilityLiveRegion="polite" style={{ backgroundColor: bg, borderRadius: radius.md, padding: space.md, flexDirection: 'row', gap: space.sm }}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ paddingTop: 1 }}>
        <Icon name={icon} size={18} color={fg} strokeWidth={tone === 'bad' ? 2.4 : 2} />
      </View>
      <View style={{ flex: 1, gap: space.sm }}>
        {typeof children === 'string' ? <CText style={{ color: fg, fontSize: fontSize.small, lineHeight: leading.small, fontWeight: weight.semibold }}>{errorMessage(children)}</CText> : children}
      </View>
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
    <Notice tone="bad" announce={errorMessage(message)}>
      <ErrorText testID={testID}>{message}</ErrorText>
      <View style={{ flexDirection: 'row' }}>
        <Button title={tr("Try again")} tone="secondary" size="sm" onPress={onRetry} testID={testID ? `${testID}-retry` : undefined} />
      </View>
    </Notice>
  );
}
