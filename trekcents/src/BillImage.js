import React, { useEffect, useState } from 'react';
import { View, Text, Image, Pressable, Modal, ActivityIndicator } from 'react-native';
import { useT } from './theme/legacy';
import { getBill } from './firebase';

// Loads a bill photo on demand, shows a small preview, and opens it full screen on tap.
export default function BillImage({ code, id, height = 150 }) {
  const t = useT();
  const [state, setState] = useState({ loading: true, data: null, failed: false });
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    setState({ loading: true, data: null, failed: false });
    getBill(code, id)
      .then((data) => { if (alive) setState({ loading: false, data, failed: !data }); })
      .catch(() => { if (alive) setState({ loading: false, data: null, failed: true }); });
    return () => { alive = false; };
  }, [code, id]);

  if (state.loading) {
    return <View style={{ height, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={t.accent} /></View>;
  }
  if (state.failed) {
    return <Text style={{ color: t.ink3, fontSize: 14 }}>The bill photo is not available.</Text>;
  }
  return (
    <View>
      <Pressable accessibilityLabel="Open bill photo" onPress={() => setOpen(true)}>
        <Image source={{ uri: state.data }} resizeMode="cover" style={{ width: '100%', height, borderRadius: 12, backgroundColor: t.surface2 }} />
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable onPress={() => setOpen(false)} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', justifyContent: 'center' }}>
          <Image source={{ uri: state.data }} resizeMode="contain" style={{ width: '100%', height: '85%' }} />
          <Text style={{ color: '#ffffff', textAlign: 'center', marginTop: 8 }}>Tap anywhere to close</Text>
        </Pressable>
      </Modal>
    </View>
  );
}
