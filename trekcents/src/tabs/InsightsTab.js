import React, { useState } from 'react';
import { ScrollView, View, Text, Share } from 'react-native';
import { useT } from '../theme/legacy';
import { Btn, Card, H2 } from '../ui';
import { Donut, Legend, PayerBars, DailyBars } from '../charts';
import { CATS } from '../categories';
import { money, fmtNum, dayLabel, dayList, balances, transfers, summaryText } from '../calc';

function Empty({ children }) {
  const t = useT();
  return <Text style={{ color: t.ink3, textAlign: 'center', paddingVertical: 16 }}>{children}</Text>;
}

export default function InsightsTab({ group, D }) {
  const t = useT();
  const cur = group.currency;
  const [sel, setSel] = useState(null);
  const [selDay, setSelDay] = useState(null);

  const selected = sel && D.byCat[sel] ? sel : null;
  const toggle = (id) => setSel(selected === id ? null : id);

  let topName = '–', topVal = 0;
  CATS.forEach((c) => { const v = D.byCat[c.id] || 0; if (v > topVal) { topVal = v; topName = c.name; } });

  const days = dayList(D.byDay);
  let peak = 0, max = 0;
  days.forEach((d, i) => { if (d.sum > max) { max = d.sum; peak = i; } });
  const dayKey = days.some((d) => d.k === selDay) ? selDay : days.length ? days[peak].k : null;
  const sd = days.filter((d) => d.k === dayKey)[0];

  const tr = transfers(D.paid, D.share, group.members);
  const netMinor = balances(D.paid, D.share, group.members);

  const stat = { flex: 1, paddingVertical: 12, paddingRight: 8 };
  const statLabel = { color: t.ink3, fontSize: 12, fontWeight: '600' };
  const statVal = { color: t.ink, fontSize: 18, fontWeight: '800', marginTop: 2 };

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 32 }}>
      <View style={{ paddingHorizontal: 2 }}>
        <Text style={{ color: t.ink3, fontSize: 12, letterSpacing: 1, textTransform: 'uppercase', fontWeight: '700' }}>Spent by everyone</Text>
        <Text style={{ color: t.ink, fontSize: 52, fontWeight: '800', marginVertical: 4 }}>
          <Text style={{ color: t.accent, fontSize: 32 }}>{cur}</Text>
          {fmtNum(D.total, cur)}
        </Text>
        <View style={{ flexDirection: 'row', borderTopWidth: 1, borderTopColor: t.line }}>
          <View style={stat}><Text style={statLabel}>Each share</Text><Text style={statVal}>{money(D.share, cur)}</Text></View>
          <View style={[stat, { paddingLeft: 12, borderLeftWidth: 1, borderLeftColor: t.line }]}><Text style={statLabel}>Expenses</Text><Text style={statVal}>{D.list.length}</Text></View>
          <View style={[stat, { paddingLeft: 12, borderLeftWidth: 1, borderLeftColor: t.line }]}>
            <Text style={statLabel}>Biggest</Text>
            <Text style={[statVal, { fontSize: 15 }]} numberOfLines={2}>{topName}</Text>
          </View>
        </View>
      </View>

      <Card>
        <H2>Where the money went</H2>
        {D.total ? (
          <View style={{ gap: 10 }}>
            <View style={{ alignItems: 'center' }}><Donut byCat={D.byCat} total={D.total} sel={selected} onSelect={toggle} cur={cur} /></View>
            <Legend byCat={D.byCat} total={D.total} sel={selected} onSelect={toggle} cur={cur} />
          </View>
        ) : <Empty>The category split appears here after the first expense.</Empty>}
      </Card>

      <Card>
        <H2>Who paid</H2>
        {D.total ? <PayerBars members={group.members} paid={D.paid} share={D.share} cur={cur} /> : <Empty>Each person&apos;s total paid shows here.</Empty>}
      </Card>

      <Card>
        <H2>Spending by day</H2>
        {sd ? (
          <>
            <Text style={{ color: t.ink2, marginBottom: 6 }}>
              <Text style={{ color: t.ink, fontWeight: '700' }}>{dayLabel(sd.k, true)}</Text>
              {' · ' + money(sd.sum, cur) + ' · ' + sd.n + (sd.n === 1 ? ' expense' : ' expenses')}
            </Text>
            <DailyBars days={days} sel={dayKey} onSelect={setSelDay} />
          </>
        ) : <Empty>Daily bars appear here once expenses are added.</Empty>}
      </Card>

      <Card>
        <H2>Settle up</H2>
        {D.total ? (
          <View>
            {group.members.map((m) => {
              const net = (netMinor[m] || 0) / 100;
              const even = net === 0;
              const ownShare = ((Math.round((D.paid[m] || 0) * 100) - (netMinor[m] || 0)) / 100);
              const pill = even
                ? { bg: t.surface2, fg: t.ink2, text: 'Settled' }
                : net > 0
                  ? { bg: t.goodBg, fg: t.good, text: '↑ Gets back ' + money(net, cur) }
                  : { bg: t.badBg, fg: t.bad, text: '↓ Owes ' + money(-net, cur) };
              return (
                <View key={m} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderTopWidth: 1, borderTopColor: t.line }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: t.ink, fontWeight: '700' }}>{m}</Text>
                    <Text style={{ color: t.ink2, fontSize: 13 }}>Paid {money(D.paid[m] || 0, cur)} {'·'} share {money(ownShare, cur)}</Text>
                  </View>
                  <View style={{ backgroundColor: pill.bg, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 99 }}>
                    <Text style={{ color: pill.fg, fontWeight: '700', fontSize: 13 }}>{pill.text}</Text>
                  </View>
                </View>
              );
            })}
            <View style={{ gap: 8, marginTop: 12 }}>
              {tr.length ? tr.map((x, i) => (
                <View key={i} style={{ flexDirection: 'row', alignItems: 'center', padding: 12, borderRadius: 12, backgroundColor: t.violetSoft }}>
                  <Text style={{ flex: 1, color: t.ink }}>
                    <Text style={{ fontWeight: '800' }}>{x.from}</Text> pays <Text style={{ fontWeight: '800' }}>{x.to}</Text>
                  </Text>
                  <Text style={{ color: t.ink, fontSize: 18, fontWeight: '800' }}>{money(x.v, cur)}</Text>
                </View>
              )) : (
                <View style={{ padding: 12, borderRadius: 12, backgroundColor: t.violetSoft }}>
                  <Text style={{ color: t.ink }}>Everyone has paid an equal share.</Text>
                </View>
              )}
            </View>
            {Math.round(D.total * 100) % group.members.length !== 0 ? (
              <Text style={{ color: t.ink3, fontSize: 12, marginTop: 8 }}>Any leftover cents are assigned in member-list order so the total settles exactly.</Text>
            ) : null}
            <Btn kind="ghost" title="Share summary" onPress={() => Share.share({ message: summaryText(group, D) })} style={{ marginTop: 14, minHeight: 46 }} />
          </View>
        ) : <Empty>Once expenses are added, this shows who owes whom.</Empty>}
      </Card>
    </ScrollView>
  );
}
