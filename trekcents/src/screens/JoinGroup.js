import React, { useState } from 'react';
import { ScrollView, View, Text, KeyboardAvoidingView, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useT } from '../theme/legacy';
import { Btn, Chip, Label, Field } from '../ui';
import { fetchGroup, withTimeout, configured } from '../firebase';
import { cleanCode, fmtCode, rememberGroup } from '../store';

export default function JoinGroup({ onBack, onJoined }) {
  const t = useT();
  const insets = useSafeAreaInsets();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function join() {
    const c = cleanCode(code);
    if (c.length !== 8) { setErr('The code has 8 letters and numbers, like ABCD-2345.'); return; }
    if (!configured) { setErr('Firebase is not set up yet. See PUBLISHING.md, step 1.'); return; }
    setBusy(true);
    setErr('');
    try {
      const g = await withTimeout(fetchGroup(c), 12000);
      if (g === 'queued') throw new Error('offline');
      if (!g) { setErr('No group found with that code. Check it and try again.'); }
      else {
        const saved = { code: c, name: g.name, members: g.members, currency: g.currency };
        await rememberGroup(saved);
        onJoined(saved);
      }
    } catch (e) {
      setErr('Could not reach the server. Check your internet connection and try again.');
    }
    setBusy(false);
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={{ padding: 16, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 32, gap: 18 }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Chip label={'‹ Back'} onPress={onBack} />
          <Text style={{ color: t.ink, fontSize: 24, fontWeight: '800' }}>Join a group</Text>
        </View>
        <View>
          <Label>Group code</Label>
          <Field
            value={fmtCode(cleanCode(code))}
            onChangeText={(v) => setCode(cleanCode(v))}
            placeholder="ABCD-2345"
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={9}
            style={{ fontSize: 24, fontWeight: '800', letterSpacing: 2 }}
          />
          <Text style={{ color: t.ink3, fontSize: 13, marginTop: 8 }}>Ask whoever created the group to share the code from the top of their group screen.</Text>
        </View>
        {err ? <Text style={{ color: t.bad, fontWeight: '600' }}>{err}</Text> : null}
        <Btn title={busy ? 'Joining…' : 'Join group'} onPress={join} disabled={busy} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
