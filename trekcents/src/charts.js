import React, { useState } from 'react';
import { View, Text, Pressable } from 'react-native';
import Svg, { Circle, G, Path, Rect, Line, Text as SText } from 'react-native-svg';
import { useT } from './theme/legacy';
import { CATS, catOf } from './categories';
import { money, dayLabel } from './calc';

export function Donut({ byCat, total, sel, onSelect, cur }) {
  const t = useT();
  const R = 46;
  const C = 2 * Math.PI * R;
  const active = CATS.filter((c) => (byCat[c.id] || 0) > 0);
  const gap = active.length > 1 ? 2.4 : 0;
  const segs = active.reduce((acc, c) => {
    const len = (byCat[c.id] / total) * C;
    const dash = Math.max(len - gap, 0.6);
    acc.list.push({ c, dash, off: -(acc.off + gap / 2) });
    acc.off += len;
    return acc;
  }, { list: [], off: 0 }).list;
  const s = sel ? catOf(sel) : null;
  const amt = s ? byCat[s.id] : total;
  return (
    <Svg width={176} height={176} viewBox="0 0 120 120">
      <G rotation="-90" origin="60, 60">
        {segs.map(({ c, dash, off: o }) => (
          <Circle
            key={c.id}
            cx="60" cy="60" r={R} fill="none"
            stroke={t.cat[c.id]} strokeWidth="16"
            strokeDasharray={[dash, C - dash]} strokeDashoffset={o}
            opacity={sel && sel !== c.id ? 0.28 : 1}
            onPress={() => onSelect(c.id)}
          />
        ))}
      </G>
      <SText x="60" y={s ? 54 : 56} fontSize="8" fill={t.ink3} textAnchor="middle">{s ? s.name : 'Total'}</SText>
      <SText x="60" y={s ? 68 : 70} fontSize={String(Math.round(amt)).length > 5 ? 11 : 13} fontWeight="700" fill={t.ink} textAnchor="middle">
        {money(amt, cur)}
      </SText>
      {s ? <SText x="60" y="79" fontSize="8" fill={t.ink3} textAnchor="middle">{Math.round((amt / total) * 100)}%</SText> : null}
    </Svg>
  );
}

export function Legend({ byCat, total, sel, onSelect, cur }) {
  const t = useT();
  const active = CATS.filter((c) => (byCat[c.id] || 0) > 0);
  return (
    <View style={{ gap: 2 }}>
      {active.map((c) => {
        const v = byCat[c.id];
        const on = sel === c.id;
        return (
          <Pressable
            key={c.id}
            onPress={() => onSelect(c.id)}
            accessibilityState={{ selected: on }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 42, paddingHorizontal: 8, borderRadius: 10, backgroundColor: on ? t.surface2 : 'transparent' }}
          >
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t.cat[c.id] }} />
            <Text style={{ flex: 1, color: t.ink, fontWeight: '600' }}>{c.name}</Text>
            <Text style={{ color: t.ink, fontWeight: '600' }}>{money(v, cur)}</Text>
            <Text style={{ width: 40, textAlign: 'right', color: t.ink3, fontSize: 13 }}>{Math.round((v / total) * 100)}%</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function PayerBars({ members, paid, share, cur }) {
  const t = useT();
  let max = Math.max(share, 1);
  members.forEach((m) => { max = Math.max(max, paid[m] || 0); });
  return (
    <View>
      {members.map((m) => (
        <View key={m} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 42 }}>
          <Text numberOfLines={1} style={{ width: 78, color: t.ink, fontWeight: '600' }}>{m}</Text>
          <View style={{ flex: 1, height: 18, borderRadius: 6, backgroundColor: t.surface2 }}>
            <View style={{ width: ((paid[m] || 0) / max) * 100 + '%', height: 18, borderRadius: 6, backgroundColor: t.violet }} />
            <View style={{ position: 'absolute', top: -4, bottom: -4, left: (share / max) * 100 + '%', width: 2, marginLeft: -1, backgroundColor: t.ink }} />
          </View>
          <Text style={{ width: 80, textAlign: 'right', color: t.ink, fontWeight: '700' }}>{money(paid[m] || 0, cur)}</Text>
        </View>
      ))}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 }}>
        <View style={{ width: 2, height: 14, backgroundColor: t.ink }} />
        <Text style={{ color: t.ink2, fontSize: 13 }}>Average share ≈ {money(share, cur)}</Text>
      </View>
    </View>
  );
}

function tick(v) {
  return v >= 1000 ? Math.round(v / 100) / 10 + 'k' : String(Math.round(v));
}

export function DailyBars({ days, sel, onSelect }) {
  const t = useT();
  const [W, setW] = useState(320);
  const H = 190, pl = 40, pr = 8, pt = 10, pb = 26;
  let max = 0;
  days.forEach((d) => { if (d.sum > max) max = d.sum; });
  const mag = Math.pow(10, Math.floor(Math.log10(max || 1)));
  const nm = (max || 1) / mag;
  const nice = nm <= 1 ? 1 : nm <= 2 ? 2 : nm <= 4 ? 4 : nm <= 5 ? 5 : 10;
  const top = nice * mag;
  const ph = H - pt - pb;
  const n = days.length;
  const slot = (W - pl - pr) / n;
  const bw = Math.min(44, slot * 0.62);
  const every = Math.ceil(n / Math.max(1, Math.floor((W - pl - pr) / 56)));
  return (
    <View onLayout={(e) => setW(Math.max(260, Math.round(e.nativeEvent.layout.width)))}>
      <Svg width={W} height={H}>
        {[0, top / 2, top].map((v) => {
          const y = H - pb - (v / top) * ph;
          return (
            <G key={v}>
              <Line x1={pl} x2={W - pr} y1={y} y2={y} stroke={t.line} strokeWidth={v === 0 ? 1.5 : 1} />
              <SText x={pl - 6} y={y + 4} fontSize="11" fill={t.ink3} textAnchor="end">{tick(v)}</SText>
            </G>
          );
        })}
        {days.map((d, i) => {
          const x = pl + slot * i + (slot - bw) / 2;
          const h = (d.sum / top) * ph;
          const y = H - pb - h;
          const r = Math.min(4, bw / 2, h);
          const on = d.k === sel;
          return (
            <G key={d.k}>
              {h > 0 ? (
                <Path
                  d={`M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + bw - r} Q${x + bw},${y} ${x + bw},${y + r} V${y + h} Z`}
                  fill={t.violet} opacity={on ? 1 : 0.5}
                />
              ) : null}
              {i % every === 0 ? (
                <SText x={x + bw / 2} y={H - 8} fontSize="11" fill={t.ink3} textAnchor="middle">{dayLabel(d.k)}</SText>
              ) : null}
              <Rect x={pl + slot * i} y={pt} width={slot} height={H - pt - pb} fill="transparent" onPress={() => onSelect(d.k)} />
            </G>
          );
        })}
      </Svg>
    </View>
  );
}
