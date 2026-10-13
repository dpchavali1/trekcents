// Expo config plugin (CNG): signs Android release builds with the MoniSplit upload key.
//
// The key never enters the repo. Its location and passwords come from Gradle properties, normally
// in ~/.gradle/gradle.properties (or ORG_GRADLE_PROJECT_<name> environment variables):
//   MONISPLIT_UPLOAD_STORE_FILE      absolute path to the .jks upload keystore
//   MONISPLIT_UPLOAD_STORE_PASSWORD
//   MONISPLIT_UPLOAD_KEY_ALIAS
//   MONISPLIT_UPLOAD_KEY_PASSWORD
// Without MONISPLIT_UPLOAD_STORE_FILE, release builds fall back to the debug key so internal test
// APKs still build; scripts/build-android.sh refuses to make a Play bundle (aab) that way.
const { withAppBuildGradle } = require('@expo/config-plugins');

const MARKER = '// @monisplit-release-signing';

const RELEASE_SIGNING = `
        release {
            ${MARKER}
            if (findProperty('MONISPLIT_UPLOAD_STORE_FILE')) {
                storeFile file(findProperty('MONISPLIT_UPLOAD_STORE_FILE'))
                storePassword findProperty('MONISPLIT_UPLOAD_STORE_PASSWORD')
                keyAlias findProperty('MONISPLIT_UPLOAD_KEY_ALIAS')
                keyPassword findProperty('MONISPLIT_UPLOAD_KEY_PASSWORD')
            }
        }`;

const RELEASE_USES =
  "signingConfig findProperty('MONISPLIT_UPLOAD_STORE_FILE') ? signingConfigs.release : signingConfigs.debug";

function applyReleaseSigning(gradle) {
  if (gradle.includes(MARKER)) return gradle;
  // buildTypes.release: the template signs with debug; [^{}] keeps the match inside that block.
  const usesDebug = /(\n {8}release \{[^{}]*?)signingConfig signingConfigs\.debug/;
  // signingConfigs: add a release config after the template's debug one.
  const debugConfig = /(signingConfigs \{\s*\n\s*debug \{[\s\S]*?\n {8}\})/;
  if (!usesDebug.test(gradle) || !debugConfig.test(gradle)) {
    throw new Error('withReleaseSigning: android/app/build.gradle no longer matches the expected template');
  }
  return gradle.replace(usesDebug, `$1${RELEASE_USES}`).replace(debugConfig, `$1${RELEASE_SIGNING}`);
}

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (c) => {
    c.modResults.contents = applyReleaseSigning(c.modResults.contents);
    return c;
  });
};
module.exports.applyReleaseSigning = applyReleaseSigning;
