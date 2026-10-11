// Plain Node environment: jest-expo replaces global fetch with a stub, and the e2e test needs real HTTP.
module.exports = {
  testEnvironment: 'node',
  moduleNameMapper: { '^expo-secure-store$': '<rootDir>/tests/e2e/mocks/secureStore.js' },
  testMatch: ['<rootDir>/tests/e2e/**/*.test.ts'],
  transform: { '\\.[jt]sx?$': ['babel-jest', { presets: ['@babel/preset-typescript'], plugins: ['@babel/plugin-transform-modules-commonjs'] }] },
};
