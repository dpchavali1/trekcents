// Emulator suites: `npm run test:emulator` starts Auth/Firestore/Storage
// emulators (JDK 21+) and runs these. Kept out of the default `npm test`.
// babel-preset-expo is nested under expo, not hoisted.
const expoPreset = require.resolve('babel-preset-expo', {
  paths: [require.resolve('expo/package.json')],
});
const tsOnly = { '\\.ts$': ['babel-jest', { presets: [expoPreset] }] };

module.exports = {
  testTimeout: 20000,
  projects: [
    {
      // Rules + functions guard: plain Node, so Firebase resolves its CJS builds.
      displayName: 'node',
      testEnvironment: 'node',
      // jose (via firebase-functions) is ESM-only; Jest 29 can't require ESM.
      transform: { '\\.[jt]s$': tsOnly['\\.ts$'] },
      transformIgnorePatterns: ['/node_modules/(?!jose/)'],
      testMatch: ['<rootDir>/tests/emulator/{rules,access}.test.ts'],
      // functions/src/access.ts and its test resolve firebase-admin from here.
      modulePaths: ['<rootDir>/functions/node_modules'],
    },
    {
      // AT-039 needs the React Native build of firebase/auth, but a real
      // fetch to reach the emulator (jest-expo's fetch sits on a mocked XHR).
      // So: Node environment, resolving the `react-native` export condition.
      displayName: 'rn-auth',
      testEnvironment: 'node',
      testEnvironmentOptions: { customExportConditions: ['react-native', 'require', 'default'] },
      // Without the `node` condition Firebase hands out ESM builds.
      transform: { '\\.m?[jt]s$': tsOnly['\\.ts$'] },
      transformIgnorePatterns: ['/node_modules/(?!(firebase|@firebase)/)'],
      testMatch: ['<rootDir>/tests/emulator/authPersistence.test.ts'],
    },
  ],
};
