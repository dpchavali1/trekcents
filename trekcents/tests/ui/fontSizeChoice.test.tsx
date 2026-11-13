// Settings text size (2026-11-12): Small is the default, every size is a choice that shows as selected, and the
// designed size (Medium) is remembered once picked.
import { makeApp } from './testApp';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DEFAULT_FONT_SCALE, readFontScale, writeFontScale } from '../../src/theme/preference';

test('no stored choice means Small (85%)', async () => {
  await makeApp();
  await AsyncStorage.clear();
  expect(DEFAULT_FONT_SCALE).toBe(0.85);
  expect(await readFontScale()).toBe(0.85);
});

test('Medium (the designed size) is stored, so it survives the new default; Small clears the key', async () => {
  await AsyncStorage.clear();
  await writeFontScale(1);
  expect(await readFontScale()).toBe(1);
  await writeFontScale(0.85);
  expect(await AsyncStorage.getItem('monisplit.fontScale.v1')).toBeNull();
  expect(await readFontScale()).toBe(0.85);
});
