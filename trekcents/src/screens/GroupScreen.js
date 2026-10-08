import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, Share, KeyboardAvoidingView, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useT } from '../theme/legacy';
import { Toast } from '../ui';
import { derive } from '../calc';
import { watchExpenses } from '../firebase';
import { fmtCode } from '../store';
import AddTab from '../tabs/AddTab';
import InsightsTab from '../tabs/InsightsTab';
import ListTab from '../tabs/ListTab';
import EditModal from '../EditModal';

const TABS = [['add', 'Add'], ['insights', 'Insights'], ['list', 'Expenses']];

export default function GroupScreen({ group, onBack }) {
  const t = useT();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState('add');
  const [items, setItems] = useState([]);
  const [status, setStatus] = useState('connecting');
  const [editing, setEditing] = useState(null);
  const [msg, setMsg] = useState('');
  const timer = useRef(null);

  useEffect(() => {
    let unsub = null;
    try {
      unsub = watchExpenses(group.code, (list) => { setItems(list); setStatus('live'); }, () => setStatus('error'));
    } catch (e) {
      setStatus('error');
    }
    return () => { if (unsub) unsub(); };
  }, [group.code]);

  const D = useMemo(() => derive(items, group.members), [items, group.members]);

  function toast(m) {
    setMsg(m);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMsg(''), 2800);
  }

  function shareCode() {
    Share.share({
      message: 'Join "' + group.name + '" on TrekCents to track our shared expenses.\nGroup code: ' + fmtCode(group.code) + '\nOpen the app, tap "Join with code" and enter it.',
    });
  }

  const dot = status === 'live' ? t.good : status === 'error' ? t.bad : t.ink3;
  const label = status === 'live' ? 'Live' : status === 'error' ? 'Offline' : 'Connecting';

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: t.bg }}>
      <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 16, paddingBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Pressable onPress={onBack} accessibilityLabel="Back to groups" hitSlop={10} style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: t.surface, borderWidth: 1, borderColor: t.line, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: t.ink, fontSize: 24, fontWeight: '700' }}>{'‹'}</Text>
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ color: t.ink, fontSize: 21, fontWeight: '800' }}>{group.name}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} />
            <Text style={{ color: t.ink2, fontSize: 13 }}>{label} {'·'} {group.members.length} people</Text>
          </View>
        </View>
        <Pressable onPress={shareCode} accessibilityLabel="Share group code" style={{ paddingHorizontal: 12, minHeight: 40, borderRadius: 99, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: t.accent, fontWeight: '800', fontSize: 13 }}>{fmtCode(group.code)}</Text>
        </Pressable>
      </View>

      <View style={{ flex: 1 }}>
        {tab === 'add' ? <AddTab group={group} toast={toast} /> : null}
        {tab === 'insights' ? <InsightsTab group={group} D={D} /> : null}
        {tab === 'list' ? <ListTab group={group} D={D} onOpen={setEditing} /> : null}
      </View>

      <View style={{ flexDirection: 'row', backgroundColor: t.surface, borderTopWidth: 1, borderTopColor: t.line, paddingBottom: insets.bottom }}>
        {TABS.map(([id, name]) => (
          <Pressable key={id} onPress={() => setTab(id)} accessibilityRole="tab" accessibilityState={{ selected: tab === id }} style={{ flex: 1, minHeight: 54, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: tab === id ? t.accent : t.ink2, fontWeight: tab === id ? '800' : '600', fontSize: 15 }}>{name}</Text>
            <View style={{ marginTop: 4, height: 3, width: 24, borderRadius: 2, backgroundColor: tab === id ? t.accent : 'transparent' }} />
          </Pressable>
        ))}
      </View>

      {editing ? <EditModal group={group} expense={editing} onClose={() => setEditing(null)} toast={toast} /> : null}
      <Toast msg={msg} bottom={insets.bottom + 72} />
    </KeyboardAvoidingView>
  );
}
