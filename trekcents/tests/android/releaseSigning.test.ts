/** @jest-environment node */
// The release-signing plugin rewrites the prebuild template's app/build.gradle; this fixture is the
// template's signingConfigs/buildTypes section as generated for SDK 57.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { applyReleaseSigning } = require('../../plugins/withReleaseSigning');

const TEMPLATE = `    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            // see https://reactnative.dev/docs/signed-apk-android.
            signingConfig signingConfigs.debug
            def enableShrinkResources = findProperty('android.enableShrinkResourcesInReleaseBuilds') ?: 'false'
            shrinkResources enableShrinkResources.toBoolean()
        }
    }
`;

test('release builds use the upload key when it is configured, debug otherwise', () => {
  const out: string = applyReleaseSigning(TEMPLATE);
  expect(out).toContain("storeFile file(findProperty('MONISPLIT_UPLOAD_STORE_FILE'))");
  expect(out).toContain(
    "signingConfig findProperty('MONISPLIT_UPLOAD_STORE_FILE') ? signingConfigs.release : signingConfigs.debug",
  );
  // the debug build type keeps the debug key
  expect(out).toMatch(/debug \{\n {12}signingConfig signingConfigs\.debug\n/);
  // the release signing config sits inside signingConfigs, before buildTypes
  expect(out.indexOf('MONISPLIT_UPLOAD_KEY_PASSWORD')).toBeLessThan(out.indexOf('buildTypes'));
  expect(out).not.toMatch(/storePassword '(?!android')/);
});

test('applying twice changes nothing', () => {
  const once = applyReleaseSigning(TEMPLATE);
  expect(applyReleaseSigning(once)).toBe(once);
});

test('an unexpected template fails loudly instead of shipping debug-signed', () => {
  expect(() => applyReleaseSigning('android {}')).toThrow(/expected template/);
});
