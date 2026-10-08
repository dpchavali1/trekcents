import React, { useState } from 'react';
import { SectionList, ScrollView, View, Text, Pressable } from 'react-native';
import { useT } from '../theme/legacy';
import { Chip } from '../ui';
import { CATS, catOf } from '../categories';
import { money, dayLabel } from '../calc';

export default function ListTab({ group, D, onOpen }) {
  const t = useT();
  const cur = group.currency;
  const [filter, setFilter] = useState(null);
  const present = CATS.filter((c) => D.byCat[c.id]);
  if (filter && !D.byCat[filter]) setFilter(null);

  const list = D.list
    .filter((e) => !filter || catOf(e.cat).id === filter)
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || ((b.ts || 0) - (a.ts || 0)));
  const sections = [];
  const idx = {};
  list.forEach((e) => {
    const k = e.date || 'none';
    if (!(k in idx)) { idx[k] = sections.length; sections.push({ key: k, sum: 0, data: [] }); }
    const s = sections[idx[k]];
    s.sum += +e.amount;
    s.data.push(e);
  });

  return (
    <View style={{ flex: 1 }}>
      {present.length > 1 ? (
        <View style={{ height: 56 }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 8, alignItems: 'center' }}>
            <Chip label="All" on={!filter} onPress={() => setFilter(null)} />
            {present.map((c) => (
              <Chip key={c.id} label={c.name} dot={t.cat[c.id]} on={filter === c.id} onPress={() => setFilter(filter === c.id ? null : c.id)} />
            ))}
          </ScrollView>
        </View>
      ) : null}
      <SectionList
        sections={sections}
        keyExtractor={(e) => e.id}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}
        ListEmptyComponent={
          <Text style={{ color: t.ink3, textAlign: 'center', paddingVertical: 40 }}>
            No expenses yet. Open the Add tab: amount, what it was for, and who paid.
          </Text>
        }
        renderSectionHeader={({ section }) => (
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 14, paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: t.line }}>
            <Text style={{ color: t.ink3, fontSize: 12, letterSpacing: 1, textTransform: 'uppercase', fontWeight: '700' }}>
              {section.key === 'none' ? 'No date' : dayLabel(section.key, true)}
            </Text>
            <Text style={{ color: t.ink3, fontSize: 12, fontWeight: '700' }}>{money(section.sum, cur)}</Text>
          </View>
        )}
        renderItem={({ item }) => {
          const c = catOf(item.cat);
          return (
            <Pressable
              onPress={() => onOpen(item)}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 58, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: t.line, backgroundColor: pressed ? t.surface2 : 'transparent' })}
            >
              <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t.cat[c.id] }} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: t.ink, fontWeight: '600', fontSize: 16 }}>{item.desc || 'Expense'}</Text>
                <Text style={{ color: t.ink2, fontSize: 13 }}>{c.name} {'·'} paid by {item.payer || '?'}</Text>
              </View>
              {item.hasBill ? (
                <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99, backgroundColor: t.violetSoft }}>
                  <Text style={{ color: t.violet, fontSize: 12, fontWeight: '700' }}>Bill</Text>
                </View>
              ) : null}
              <Text style={{ color: t.ink, fontWeight: '800', fontSize: 17 }}>{money(+item.amount, cur)}</Text>
            </Pressable>
          );
        }}
      />
    </View>
  );
}
