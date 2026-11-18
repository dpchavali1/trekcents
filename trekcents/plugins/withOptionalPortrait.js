// Expo config plugin (CNG): "orientation": "portrait" sets screenOrientation on the activity, which Android reads
// as requiring android.hardware.screen.portrait. Play then hides the app from devices without that feature
// (tablets, desktops, XR) and refuses to send a release for review. The app still prefers portrait; it just
// no longer demands it (Android 16+ ignores the orientation lock on large screens anyway).
const { withAndroidManifest } = require('@expo/config-plugins');

const FEATURE = 'android.hardware.screen.portrait';

module.exports = function withOptionalPortrait(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    const features = (manifest['uses-feature'] ??= []);
    const existing = features.find((f) => f.$['android:name'] === FEATURE);
    if (existing) existing.$['android:required'] = 'false';
    else features.push({ $: { 'android:name': FEATURE, 'android:required': 'false' } });
    return cfg;
  });
};
