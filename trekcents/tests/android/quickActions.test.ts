import { quickActionPath } from '../../src/share/quickActions';
import { redirectSystemPath } from '../../src/app/+native-intent';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { shortcutsXml, addShortcutsMeta, SHORTCUTS } = require('../../plugins/withMoniSplitQuickActions');

test.each([['scan', '/scan'], ['paste', '/paste'], ['inbox', '/inbox']])('%s opens its screen', (name, path) => {
  expect(quickActionPath(name)).toBe(path);
});

test.each(['', 'share', 'group', 'constructor', '__proto__', 'toString', '../inbox'])('"%s" is not a quick action', (name) => {
  expect(quickActionPath(name)).toBeNull();
});

test('the launcher shortcut URLs are routed; other links are untouched', async () => {
  expect(await redirectSystemPath({ path: 'monisplit://paste', initial: true })).toBe('/paste');
  expect(await redirectSystemPath({ path: 'monisplit://scan', initial: false })).toBe('/scan');
  expect(await redirectSystemPath({ path: 'monisplit://inbox', initial: false })).toBe('/inbox');
  expect(await redirectSystemPath({ path: 'monisplit://join/abc', initial: false })).toBe('monisplit://join/abc');
  expect(await redirectSystemPath({ path: 'https://paste/', initial: false })).toBe('https://paste/');
  expect(await redirectSystemPath({ path: 'monisplit://expo-sharing', initial: false })).toBe('/share');
});

test('Android shortcuts.xml has one VIEW shortcut per quick action, targeting the app', () => {
  const xml: string = shortcutsXml('com.trekcents.app', 'monisplit');
  for (const s of SHORTCUTS) {
    expect(xml).toContain(`android:shortcutId="${s.id}"`);
    expect(xml).toContain(`android:data="monisplit://${s.id}"`);
    expect(quickActionPath(s.id)).not.toBeNull(); // every shortcut is one the app honours
  }
  expect(xml.match(/<shortcut /g)).toHaveLength(3);
  expect(xml).toContain('android:targetPackage="com.trekcents.app"');
});

test('the manifest points the main activity at the shortcuts once', () => {
  const manifest = { manifest: { application: [{ activity: [{ $: { 'android:name': '.MainActivity' }, 'intent-filter': [{ action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }], category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }] }] }] }] } };
  addShortcutsMeta(manifest);
  addShortcutsMeta(manifest);
  const meta = manifest.manifest.application[0].activity[0] as unknown as { 'meta-data': { $: Record<string, string> }[] };
  expect(meta['meta-data'].filter((m) => m.$['android:name'] === 'android.app.shortcuts')).toHaveLength(1);
});
