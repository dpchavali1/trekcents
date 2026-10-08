import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const json = async (relative) => JSON.parse(await readFile(new URL(relative, import.meta.url), 'utf8'));

test('TrekCents app metadata matches on Android and iOS', async () => {
  const app = (await json('../app.json')).expo;
  const pkg = await json('../package.json');
  const lock = await json('../package-lock.json');
  assert.equal(app.name, 'TrekCents');
  assert.equal(app.slug, 'trekcents');
  assert.equal(app.android.package, 'com.trekcents.app');
  assert.equal(app.ios.bundleIdentifier, 'com.trekcents.app');
  assert.equal(pkg.name, 'trekcents');
  assert.equal(lock.name, 'trekcents');
  assert.equal(lock.packages[''].name, 'trekcents');
});

test('preview Android profile builds an installable APK', async () => {
  const eas = await json('../eas.json');
  assert.equal(eas.build.preview.distribution, 'internal');
  assert.equal(eas.build.preview.android.buildType, 'apk');
});

test('existing groups and payer names migrate from legacy Expo Go keys', async () => {
  const saved = new Map();
  const group = { code: 'ABCDEFGH', name: 'Family trip', members: ['A', 'B'], currency: '$' };
  saved.set('triptally.groups.v1', JSON.stringify([group]));
  saved.set('triptally.payer.ABCDEFGH', 'B');
  globalThis.__trekcentsTestStorage = {
    async getItem(k) { return saved.has(k) ? saved.get(k) : null; },
    async setItem(k, v) { saved.set(k, v); },
  };
  const source = (await readFile(new URL('../src/store.js', import.meta.url), 'utf8'))
    .replace("import AsyncStorage from '@react-native-async-storage/async-storage';", 'const AsyncStorage = globalThis.__trekcentsTestStorage;');
  const url = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
  const store = await import(url);
  assert.deepEqual(await store.loadGroups(), [group]);
  assert.equal(saved.get('trekcents.groups.v1'), JSON.stringify([group]));
  assert.equal(await store.loadPayer('ABCDEFGH'), 'B');
  assert.equal(saved.get('trekcents.payer.ABCDEFGH'), 'B');
  assert.deepEqual(await store.forgetGroup('ABCDEFGH'), []);
  assert.deepEqual(await store.loadGroups(), []);
  delete globalThis.__trekcentsTestStorage;
});
