import React, { useState } from 'react';
import { View, Image, Text, Pressable, ActivityIndicator } from 'react-native';
import { useT } from './theme/legacy';
import { Chip, Row } from './ui';
import { pickBill } from './bills';

// Take a photo of a bill or choose one from the gallery. `bill` is { uri, data } or null.
export default function BillPicker({ bill, onChange, toast }) {
  const t = useT();
  const [busy, setBusy] = useState(false);

  async function go(source) {
    setBusy(true);
    try {
      const b = await pickBill(source);
      if (b) onChange(b);
    } catch (e) {
      toast && toast(e && e.message ? e.message : 'Could not read that photo.');
    }
    setBusy(false);
  }

  return (
    <View style={{ gap: 10 }}>
      <Row>
        <Chip label={bill ? 'Retake photo' : 'Take bill photo'} onPress={() => go('camera')} />
        <Chip label="From gallery" onPress={() => go('library')} />
        {busy ? <ActivityIndicator color={t.accent} style={{ marginLeft: 6 }} /> : null}
      </Row>
      {bill ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Image source={{ uri: bill.uri }} style={{ width: 72, height: 72, borderRadius: 10, backgroundColor: t.surface2 }} />
          <Text style={{ flex: 1, color: t.ink2, fontSize: 14 }}>Bill attached</Text>
          <Pressable onPress={() => onChange(null)} accessibilityLabel="Remove bill photo" hitSlop={10}>
            <Text style={{ color: t.bad, fontWeight: '700' }}>Remove</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
