import React, { useState } from 'react';
import { ScrollView, View, Text, KeyboardAvoidingView, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useT } from '../theme/legacy';
import { Btn, Chip, Label, Field, Row } from '../ui';
import { createGroup, withTimeout, configured } from '../firebase';
import { makeCode, rememberGroup } from '../store';

const CURRENCIES = ['₹', '$', '€', '£'];

export default function NewGroup({ onBack, onCreated }) {
  const t = useT();
  const insets = useSafeAreaInsets();
  const [name, setName] = useState('');
  const [member, setMember] = useState('');
  const [members, setMembers] = useState([]);
  const [currency, setCurrency] = useState('₹');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  function addMember() {
    const m = member.trim().slice(0, 20);
    if (!m) return;
    if (members.some((x) => x.toLowerCase() === m.toLowerCase())) { setErr(m + ' is already in the list.'); return; }
    if (members.length >= 12) { setErr('A group can have up to 12 people.'); return; }
    setMembers(members.concat(m));
    setMember('');
    setErr('');
  }

  async function create() {
    if (!name.trim()) { setErr('Give the group a name, like "Goa weekend".'); return; }
    if (members.length < 2) { setErr('Add at least two people.'); return; }
    if (!configured) { setErr('Firebase is not set up yet. See PUBLISHING.md, step 1.'); return; }
    setBusy(true);
    setErr('');
    try {
      const g = { code: makeCode(), name: name.trim().slice(0, 40), members, currency };
      const r = await withTimeout(createGroup(g), 12000);
      if (r === 'queued') throw new Error('offline');
      await rememberGroup(g);
      onCreated(g);
    } catch (e) {
      setErr('Could not create the group. Check your internet connection and try again.');
    }
    setBusy(false);
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={{ padding: 16, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 32, gap: 18 }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Chip label={'‹ Back'} onPress={onBack} />
          <Text style={{ color: t.ink, fontSize: 24, fontWeight: '800' }}>New group</Text>
        </View>
        <View>
          <Label>Group name</Label>
          <Field value={name} onChangeText={setName} placeholder="Goa weekend, Office lunch, Flat bills" maxLength={40} />
        </View>
        <View style={{ gap: 8 }}>
          <Label>Who is in the group</Label>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Field value={member} onChangeText={setMember} placeholder="Name" maxLength={20} onSubmitEditing={addMember} returnKeyType="done" style={{ flex: 1 }} />
            <Btn kind="ghost" title="Add" onPress={addMember} style={{ minHeight: 50 }} />
          </View>
          <Row>
            {members.map((m) => <Chip key={m} label={m + '  ×'} on tone="violet" onPress={() => setMembers(members.filter((x) => x !== m))} />)}
          </Row>
          <Text style={{ color: t.ink3, fontSize: 13 }}>Expenses are split equally between everyone listed. Tap a name to remove it.</Text>
        </View>
        <View>
          <Label>Currency</Label>
          <Row>{CURRENCIES.map((c) => <Chip key={c} label={c} on={currency === c} onPress={() => setCurrency(c)} />)}</Row>
        </View>
        {err ? <Text style={{ color: t.bad, fontWeight: '600' }}>{err}</Text> : null}
        <Btn title={busy ? 'Creating…' : 'Create group'} onPress={create} disabled={busy} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
