import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const json = async (relative) => JSON.parse(await readFile(new URL(relative, import.meta.url), 'utf8'));

test('MoniSplit app metadata matches on Android and iOS', async () => {
  const app = (await json('../app.json')).expo;
  const pkg = await json('../package.json');
  const lock = await readFile(new URL('../pnpm-lock.yaml', import.meta.url), 'utf8');
  assert.equal(app.name, 'MoniSplit');
  assert.equal(app.slug, 'trekcents');
  assert.equal(app.android.package, 'com.trekcents.app');
  assert.equal(app.ios.bundleIdentifier, 'com.trekcents.app');
  assert.equal(pkg.name, 'trekcents');
  // pnpm is the package manager (pkg.packageManager); an npm lockfile here means someone ran `npm install`.
  assert.match(pkg.packageManager, /^pnpm@/);
  assert.match(lock, /^lockfileVersion: /);
  await assert.rejects(readFile(new URL('../package-lock.json', import.meta.url)), { code: 'ENOENT' });
});
