// Which server a build talks to, and the local storage names that follow from it (identity isolation I9).
// Staging and production builds share an app ID today, so they share SQLite files and the keychain: every name
// that holds account data is keyed by environment. Production keeps the original unkeyed names so installs from
// before this change open their existing data and login.

const PRODUCTION_ORIGIN = 'https://monisplit.com';

export function environmentOf(apiBaseUrl: string | null): string {
  if (!apiBaseUrl) return 'local';
  let url: URL;
  try { url = new URL(apiBaseUrl); } catch { return 'invalid'; }
  if (url.origin === PRODUCTION_ORIGIN) return 'production';
  // Host and port only; secure-store keys allow letters, digits, '.', '-' and '_'.
  return url.host.toLowerCase().replace(/[^a-z0-9.-]/g, '_');
}

export function storageNames(environment: string) {
  const prod = environment === 'production';
  const ns = prod ? 'trekcents.v2' : `trekcents.v2.${environment}`;
  return {
    database: prod ? 'trekcents-v2.db' : `trekcents-v2.${environment}.db`,
    identityKey: `${ns}.identity`,
    stagedIdentityKey: `${ns}.identity.staged`,
    killListKey: `${ns}.featuresOff`,
  };
}
