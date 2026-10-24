// Show QR: the in-person way to share MoniSplit. A friend points their phone camera at this screen and lands on
// monisplit.com/get, which opens the right store. Dark modules on white in both themes (cameras need the contrast),
// and the screen stays awake while it is showing.
import React, { useMemo } from 'react';
import { View } from 'react-native';
import { useKeepAwake } from 'expo-keep-awake';
import Svg, { Path, Rect } from 'react-native-svg';
import { GET_APP_URL } from '../../brand';
import { qrMatrix, qrPath } from '../../qrMatrix';
import { tr } from '../../i18n/index';
import { radius, space } from '../../theme';
import { Body } from '../../components/ui';

export function AppQr() {
  useKeepAwake('monisplit-show-qr');
  const { d, size } = useMemo(() => {
    const m = qrMatrix(GET_APP_URL);
    return { d: qrPath(m), size: m.length + 8 };
  }, []);
  return (
    <>
      <View
        style={{ alignSelf: 'center', width: '100%', maxWidth: 320, aspectRatio: 1, backgroundColor: '#FFFFFF', borderRadius: radius.lg, padding: space.sm }}
        accessible
        accessibilityRole="image"
        accessibilityLabel={tr("QR code for {0}", [GET_APP_URL])}
        testID="app-qr"
      >
        <Svg width="100%" height="100%" viewBox={`0 0 ${size} ${size}`}>
          <Rect width={size} height={size} fill="#FFFFFF" />
          <Path d={d} fill="#0E1436" />
        </Svg>
      </View>
      <Body>{tr("Ask your friend to point their phone camera at this code. It opens MoniSplit in their app store.")}</Body>
      <Body muted small>{tr("Hard to scan? Turn your screen brightness up.")}</Body>
    </>
  );
}
