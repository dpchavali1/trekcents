import React from 'react';
import { Pressable, Text, View, TextInput } from 'react-native';
import { useT } from './theme/legacy';
import { todayStr, shiftDay, dayLabel } from './calc';

export function Btn({ title, onPress, kind = 'primary', disabled, style }) {
  const t = useT();
  const bg = kind === 'primary' ? t.accent : kind === 'danger' ? t.bad : t.surface;
  const fg = kind === 'primary' ? t.accentInk : kind === 'danger' ? '#ffffff' : t.ink;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        {
          minHeight: 52, borderRadius: 14, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center',
          backgroundColor: bg, borderWidth: kind === 'ghost' ? 1 : 0, borderColor: t.line,
          opacity: disabled ? 0.55 : pressed ? 0.85 : 1,
        },
        style,
      ]}
    >
      <Text style={{ color: fg, fontSize: 17, fontWeight: '700' }}>{title}</Text>
    </Pressable>
  );
}

export function Chip({ label, on, onPress, dot, big, tone, style }) {
  const t = useT();
  const onBg = tone === 'violet' ? t.violet : t.ink;
  const onFg = tone === 'violet' ? '#ffffff' : t.surface;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!on }}
      style={[
        {
          flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
          minHeight: big ? 48 : 38, paddingHorizontal: big ? 10 : 14, borderRadius: 99, borderWidth: 1,
          borderColor: on ? onBg : t.line, backgroundColor: on ? onBg : t.surface,
        },
        big ? { flexGrow: 1, flexBasis: 0 } : null,
        style,
      ]}
    >
      {dot ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: dot }} /> : null}
      <Text style={{ color: on ? onFg : t.ink2, fontSize: big ? 16 : 14, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

export function Card({ children, style }) {
  const t = useT();
  return (
    <View style={[{ backgroundColor: t.surface, borderColor: t.line, borderWidth: 1, borderRadius: 16, padding: 16 }, style]}>
      {children}
    </View>
  );
}

export function H2({ children }) {
  const t = useT();
  return <Text style={{ color: t.ink, fontSize: 18, fontWeight: '800', marginBottom: 12 }}>{children}</Text>;
}

export function Label({ children }) {
  const t = useT();
  return (
    <Text style={{ fontSize: 12, letterSpacing: 1, textTransform: 'uppercase', color: t.ink3, fontWeight: '700', marginBottom: 6 }}>
      {children}
    </Text>
  );
}

export function Field(props) {
  const t = useT();
  return (
    <TextInput
      placeholderTextColor={t.ink3}
      {...props}
      style={[
        { minHeight: 50, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: t.line, backgroundColor: t.surface2, color: t.ink, fontSize: 16 },
        props.style,
      ]}
    />
  );
}

export function Row({ children, style }) {
  return <View style={[{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, style]}>{children}</View>;
}

export function DateStepper({ value, onChange }) {
  const t = useT();
  const today = todayStr();
  const atToday = value >= today;
  const sq = { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: t.surface2 };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Pressable accessibilityLabel="Previous day" onPress={() => onChange(shiftDay(value, -1))} style={sq}>
        <Text style={{ color: t.ink, fontSize: 22, fontWeight: '700' }}>{'‹'}</Text>
      </Pressable>
      <Text style={{ flex: 1, textAlign: 'center', color: t.ink, fontSize: 16, fontWeight: '700' }}>
        {value === today ? 'Today' : dayLabel(value, true)}
      </Text>
      <Pressable
        accessibilityLabel="Next day"
        disabled={atToday}
        onPress={() => onChange(shiftDay(value, 1))}
        style={[sq, { opacity: atToday ? 0.35 : 1 }]}
      >
        <Text style={{ color: t.ink, fontSize: 22, fontWeight: '700' }}>{'›'}</Text>
      </Pressable>
    </View>
  );
}

export function Toast({ msg, bottom }) {
  const t = useT();
  if (!msg) return null;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 16, right: 16, bottom, alignItems: 'center' }}>
      <View style={{ backgroundColor: t.ink, paddingHorizontal: 18, paddingVertical: 12, borderRadius: 12 }}>
        <Text style={{ color: t.surface, fontWeight: '600', fontSize: 14 }}>{msg}</Text>
      </View>
    </View>
  );
}
