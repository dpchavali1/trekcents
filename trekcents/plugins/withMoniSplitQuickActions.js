// Expo config plugin (CNG): Android launcher shortcuts (long-press the app icon) for Scan bill,
// Paste transaction and Review Inbox. Static shortcuts: each is a VIEW intent for monisplit://<name>,
// which src/app/+native-intent.ts maps to a screen. No data is carried and nothing is saved.
// iOS counterpart: UIApplicationShortcutItems in ios/MoniSplit/Info.plist + SceneDelegate (hand-maintained).
const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withDangerousMod, withStringsXml, AndroidConfig } = require('@expo/config-plugins');

const SHORTCUTS = [
  { id: 'scan', label: 'Scan bill' },
  { id: 'paste', label: 'Paste transaction' },
  { id: 'inbox', label: 'Review Inbox' },
];

const stringName = (id) => `shortcut_${id}`;

function shortcutsXml(packageName, scheme) {
  const items = SHORTCUTS.map(
    (s) => `    <shortcut android:shortcutId="${s.id}" android:enabled="true" android:shortcutShortLabel="@string/${stringName(s.id)}">
        <intent android:action="android.intent.action.VIEW" android:targetPackage="${packageName}" android:targetClass="${packageName}.MainActivity" android:data="${scheme}://${s.id}" />
    </shortcut>`,
  ).join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>\n<shortcuts xmlns:android="http://schemas.android.com/apk/res/android">\n${items}\n</shortcuts>\n`;
}

function addShortcutsMeta(manifest) {
  const activity = AndroidConfig.Manifest.getMainActivityOrThrow(manifest);
  const meta = (activity['meta-data'] = activity['meta-data'] ?? []);
  if (!meta.some((m) => m.$['android:name'] === 'android.app.shortcuts')) {
    meta.push({ $: { 'android:name': 'android.app.shortcuts', 'android:resource': '@xml/shortcuts' } });
  }
  return manifest;
}

module.exports = function withMoniSplitQuickActions(config) {
  const packageName = config.android && config.android.package;
  const scheme = typeof config.scheme === 'string' ? config.scheme : null;
  if (!packageName || !scheme) throw new Error('withMoniSplitQuickActions: set expo.android.package and expo.scheme in app.json');

  config = withAndroidManifest(config, (c) => {
    c.modResults = addShortcutsMeta(c.modResults);
    return c;
  });
  config = withStringsXml(config, (c) => {
    for (const s of SHORTCUTS) {
      c.modResults = AndroidConfig.Strings.setStringItem([{ $: { name: stringName(s.id) }, _: s.label }], c.modResults);
    }
    return c;
  });
  return withDangerousMod(config, [
    'android',
    (c) => {
      const dir = path.join(c.modRequest.platformProjectRoot, 'app/src/main/res/xml');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'shortcuts.xml'), shortcutsXml(packageName, scheme));
      return c;
    },
  ]);
};
module.exports.shortcutsXml = shortcutsXml;
module.exports.addShortcutsMeta = addShortcutsMeta;
module.exports.SHORTCUTS = SHORTCUTS;
