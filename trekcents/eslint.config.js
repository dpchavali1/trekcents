// https://docs.expo.dev/guides/using-eslint/
const { defineConfig, globalIgnores } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const globals = require('globals');

module.exports = defineConfig([
  globalIgnores(['dist/*', 'node_modules/*']),
  expoConfig,
  {
    files: ['tests/**/*.mjs'],
    languageOptions: { globals: globals.node },
  },
  {
    // V1 screens predating lint. They are replaced in ticket T09; remove this block then.
    files: [
      'src/BillImage.js',
      'src/EditModal.js',
      'src/charts.js',
      'src/screens/*.js',
      'src/tabs/*.js',
    ],
    rules: {
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/immutability': 'warn',
      'react/no-unescaped-entities': 'warn',
    },
  },
]);
