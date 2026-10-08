// https://docs.expo.dev/guides/using-eslint/
const { defineConfig, globalIgnores } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const globals = require('globals');

module.exports = defineConfig([
  // functions/lib is the gitignored esbuild output of functions/src.
  globalIgnores(['dist/*', 'node_modules/*', 'functions/lib/*']),
  expoConfig,
  {
    files: ['tests/**/*.mjs', 'tests/emulator/*.js'],
    languageOptions: { globals: globals.node },
  },
  {
    // AT-041 / spec 7.1: Firebase JS Storage uploads are unsupported on React
    // Native. Receipts go through src/data/receiptFiles.ts (ADR-003).
    files: ['src/**/*.{js,jsx,ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ['firebase/storage', '@firebase/storage'].map((name) => ({
            name,
            message: 'Unsupported on React Native (spec 7.1). Use src/data/receiptFiles.ts (ADR-003).',
          })),
        },
      ],
    },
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
