// Identity phase 1 item 9: staging and production builds on one device never share a database or a credential.
import { environmentOf, storageNames } from '../../src/data/environment';

test('the production server keeps the original names, so existing installs are untouched', () => {
  expect(environmentOf('https://monisplit.com')).toBe('production');
  expect(storageNames('production')).toEqual({
    database: 'trekcents-v2.db', identityKey: 'trekcents.v2.identity', stagedIdentityKey: 'trekcents.v2.identity.staged', killListKey: 'trekcents.v2.featuresOff',
  });
});

test('staging and production builds on one device use different databases and secure-storage keys', () => {
  const staging = storageNames(environmentOf('https://staging.monisplit.com'));
  const production = storageNames(environmentOf('https://monisplit.com'));
  for (const k of Object.keys(production) as (keyof typeof production)[]) expect(staging[k]).not.toBe(production[k]);
  expect(staging.database).toBe('trekcents-v2.staging.monisplit.com.db');
});

test('every other server, and a build with none, gets its own names, valid as secure-store keys', () => {
  expect(environmentOf('http://10.0.2.2:8787')).toBe('10.0.2.2_8787');
  expect(environmentOf('https://api.example.com/base')).toBe('api.example.com');
  expect(environmentOf(null)).toBe('local');
  for (const env of ['10.0.2.2_8787', 'local']) {
    for (const v of Object.values(storageNames(env))) expect(v).toMatch(/^[A-Za-z0-9._-]+$/);
  }
});
