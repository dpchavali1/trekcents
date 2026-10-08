import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (relative) => readFile(new URL(relative, import.meta.url), 'utf8');

test('Firebase project config is filled and matches the registered web app', async () => {
  const source = await read('../src/firebaseConfig.js');
  const properties = Object.fromEntries(
    [...source.matchAll(/^\s*(apiKey|authDomain|projectId|storageBucket|messagingSenderId|appId):\s*['"]([^'"]+)['"],?\s*$/gm)]
      .map(([, name, value]) => [name, value]),
  );
  assert.equal(Object.keys(properties).length, 6);
  assert.equal(properties.projectId, 'trekcents');
  assert.equal(properties.authDomain, 'trekcents.firebaseapp.com');
  assert.equal(properties.storageBucket, 'trekcents.firebasestorage.app');
  assert.equal(properties.messagingSenderId, '309052036716');
  assert.equal(properties.appId, '1:309052036716:web:eb693efc7acfc1cc1f6a49');
  assert.match(properties.apiKey, /^AIza[\w-]{35}$/);
  assert.doesNotMatch(source, /PASTE_(API_KEY|PROJECT_ID|SENDER_ID|APP_ID)/);
});

test('Firestore rules and Android preview build config are included', async () => {
  const rules = await read('../firestore.rules');
  const eas = JSON.parse(await read('../eas.json'));
  assert.match(rules, /match \/groups\/\{code\}/);
  assert.equal(eas.build.preview.android.buildType, 'apk');
});
