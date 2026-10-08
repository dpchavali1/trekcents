import React from 'react';
import { ScrollView, View, Text, Pressable, Alert } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useT } from '../theme/legacy';
import { Btn, Card } from '../ui';
import { configured } from '../firebase';
import { fmtCode } from '../store';

export default function Home({ groups, onOpen, onNew, onJoin, onForget }) {
  const t = useT();
  const insets = useSafeAreaInsets();

  function askForget(g) {
    Alert.alert('Remove "' + g.name + '" from this phone?', 'The group and its expenses stay saved for everyone. You can join again with the code ' + fmtCode(g.code) + '.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => onForget(g.code) },
    ]);
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ padding: 16, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 32, gap: 16 }}>
      <View>
        <Text style={{ color: t.ink, fontSize: 36, fontWeight: '800' }}>TrekCents</Text>
        <Text style={{ color: t.ink2, fontSize: 16, marginTop: 4 }}>Track shared spending on any trip and settle up fairly.</Text>
      </View>

      {!configured ? (
        <View style={{ padding: 14, borderRadius: 12, backgroundColor: t.accentSoft }}>
          <Text style={{ color: t.ink, fontWeight: '700' }}>Firebase is not set up yet</Text>
          <Text style={{ color: t.ink2, marginTop: 4 }}>Paste your project values into src/firebaseConfig.js, then restart the app. PUBLISHING.md, step 1 shows where to find them.</Text>
        </View>
      ) : null}

      <View style={{ gap: 10 }}>
        <Btn title="New group" onPress={onNew} />
        <Btn kind="ghost" title="Join with code" onPress={onJoin} />
      </View>

      <View style={{ gap: 10 }}>
        <Text style={{ color: t.ink3, fontSize: 12, letterSpacing: 1, textTransform: 'uppercase', fontWeight: '700' }}>Your groups</Text>
        {groups.length === 0 ? (
          <Text style={{ color: t.ink3 }}>No groups yet. Create one for your next trip, or join a friend's with their code.</Text>
        ) : groups.map((g) => (
          <Pressable key={g.code} onPress={() => onOpen(g)} onLongPress={() => askForget(g)} accessibilityHint="Long press to remove from this phone">
            <Card style={{ gap: 4 }}>
              <Text style={{ color: t.ink, fontSize: 18, fontWeight: '800' }}>{g.name}</Text>
              <Text numberOfLines={1} style={{ color: t.ink2 }}>{g.members.join(' · ')}</Text>
              <Text style={{ color: t.accent, fontWeight: '700', fontSize: 13 }}>Code {fmtCode(g.code)}</Text>
            </Card>
          </Pressable>
        ))}
        {groups.length ? <Text style={{ color: t.ink3, fontSize: 13 }}>Long press a group to remove it from this phone.</Text> : null}
      </View>
    </ScrollView>
  );
}
