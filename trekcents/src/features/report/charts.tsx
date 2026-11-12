// Hand-drawn report charts (docs/GROUP_REPORT_PLAN.md). Every chart has a text equivalent (spec 12): the legend
// rows below it carry each value in words and are the tap targets for screen readers; the drawing repeats them.
import React from 'react';
import { Pressable, View } from 'react-native';
import Svg, { Circle, Rect } from 'react-native-svg';
import { Body } from '../../components/ui';
import { TOUCH, useTheme, space } from '../../theme';

export interface ChartRow {
  key: string;
  label: string;
  // Already formatted (money, percent).
  value: string;
  minor: number;
}

const color = (palette: readonly string[], i: number) => palette[i % palette.length];

function LegendRow({ label, value, swatch, onPress, testID }: { label: string; value: string; swatch?: string; onPress: () => void; testID?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${value}`}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => ({ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: 10, opacity: pressed ? 0.7 : 1 })}
    >
      {swatch ? <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: swatch }} /> : null}
      <Body small style={{ flex: 1 }}>{label}</Body>
      <Body small style={{ fontWeight: '700' }}>{value}</Body>
    </Pressable>
  );
}

// Share of the total per row, as a ring; a single row is a full ring.
export function Doughnut({ rows, onPress, testID }: { rows: readonly ChartRow[]; onPress: (key: string) => void; testID?: string }) {
  const t = useTheme();
  const size = 160;
  const stroke = 28;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const total = rows.reduce((n, x) => n + x.minor, 0);
  let offset = 0;
  return (
    <View style={{ gap: space.sm }} testID={testID}>
      <View style={{ alignItems: 'center' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <Circle cx={size / 2} cy={size / 2} r={r} stroke={t.surface2} strokeWidth={stroke} fill="none" />
          {total > 0
            ? rows.map((row, i) => {
                const len = (row.minor / total) * circ;
                const seg = (
                  <Circle
                    key={row.key}
                    cx={size / 2}
                    cy={size / 2}
                    r={r}
                    fill="none"
                    stroke={color(t.chart, i)}
                    strokeWidth={stroke}
                    strokeDasharray={`${len} ${circ - len}`}
                    strokeDashoffset={-offset}
                    transform={`rotate(-90 ${size / 2} ${size / 2})`}
                    onPress={() => onPress(row.key)}
                  />
                );
                offset += len;
                return seg;
              })
            : null}
        </Svg>
      </View>
      {rows.map((row, i) => (
        <LegendRow key={row.key} label={row.label} value={row.value} swatch={color(t.chart, i)} onPress={() => onPress(row.key)} testID={testID ? `${testID}-${row.key}` : undefined} />
      ))}
    </View>
  );
}

// Two bars per person: what they paid and their share, on one scale.
export function GroupedBars({
  rows,
  paidLabel,
  shareLabel,
  onPress,
  testID,
}: {
  rows: readonly { key: string; label: string; paidMinor: number; shareMinor: number; paid: string; share: string }[];
  paidLabel: string;
  shareLabel: string;
  onPress: (key: string) => void;
  testID?: string;
}) {
  const t = useTheme();
  const max = Math.max(1, ...rows.flatMap((r) => [r.paidMinor, r.shareMinor]));
  const width = (m: number) => Math.max(1, (m / max) * 100);
  return (
    <View style={{ gap: 6 }} testID={testID}>
      <View style={{ flexDirection: 'row', gap: space.lg }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Body small muted style={{ color: t.chart[0] }}>■ {paidLabel}</Body>
        <Body small muted style={{ color: t.chart[1] }}>■ {shareLabel}</Body>
      </View>
      {rows.map((r) => (
        <Pressable
          key={r.key}
          accessibilityRole="button"
          accessibilityLabel={`${r.label}, ${r.paid}, ${r.share}`}
          onPress={() => onPress(r.key)}
          testID={testID ? `${testID}-${r.key}` : undefined}
          style={({ pressed }) => ({ minHeight: TOUCH, gap: space.xs, paddingVertical: space.xs, opacity: pressed ? 0.7 : 1 })}
        >
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: space.sm }}>
            <Body small style={{ fontWeight: '700', flexShrink: 1 }}>{r.label}</Body>
            <Body small muted>{`${r.paid} · ${r.share}`}</Body>
          </View>
          <Svg width="100%" height={22} viewBox="0 0 100 22" preserveAspectRatio="none">
            <Rect x={0} y={0} width={width(r.paidMinor)} height={9} rx={2} fill={t.chart[0]} />
            <Rect x={0} y={12} width={width(r.shareMinor)} height={9} rx={2} fill={t.chart[1]} />
          </Svg>
        </Pressable>
      ))}
    </View>
  );
}

// One column per day with spending, in date order; the rows below list the same days.
export function DayBars({ rows, onPress, testID }: { rows: readonly ChartRow[]; onPress: (key: string) => void; testID?: string }) {
  const t = useTheme();
  const max = Math.max(1, ...rows.map((r) => r.minor));
  const h = 120;
  const slot = 100 / Math.max(1, rows.length);
  return (
    <View style={{ gap: space.sm }} testID={testID}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Svg width="100%" height={h} viewBox={`0 0 100 ${h}`} preserveAspectRatio="none">
          {rows.map((r, i) => {
            const bh = Math.max(2, (r.minor / max) * h);
            return <Rect key={r.key} x={i * slot + slot * 0.15} y={h - bh} width={slot * 0.7} height={bh} rx={1} fill={t.chart[0]} onPress={() => onPress(r.key)} />;
          })}
        </Svg>
      </View>
      {rows.map((r) => (
        <LegendRow key={r.key} label={r.label} value={r.value} onPress={() => onPress(r.key)} testID={testID ? `${testID}-${r.key}` : undefined} />
      ))}
    </View>
  );
}
