import AsyncStorage from '@react-native-async-storage/async-storage';

const GROUPS = 'trekcents.groups.v1';
const payerKey = (code) => 'trekcents.payer.' + code;
// Read legacy keys only to preserve groups and payer selections from earlier test installs.
const LEGACY_GROUPS = 'triptally.groups.v1';
const legacyPayerKey = (code) => 'triptally.payer.' + code;

export async function loadGroups() {
  try {
    let raw = await AsyncStorage.getItem(GROUPS);
    if (raw === null) {
      raw = await AsyncStorage.getItem(LEGACY_GROUPS);
      if (raw !== null) {
        // Migrated data remains readable even if the new write fails.
        try { await AsyncStorage.setItem(GROUPS, raw); } catch (e) {}
      }
    }
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}
export async function rememberGroup(g) {
  const list = (await loadGroups()).filter((x) => x.code !== g.code);
  list.unshift({ code: g.code, name: g.name, members: g.members, currency: g.currency });
  try { await AsyncStorage.setItem(GROUPS, JSON.stringify(list)); } catch (e) {}
  return list;
}
export async function forgetGroup(code) {
  const list = (await loadGroups()).filter((x) => x.code !== code);
  try { await AsyncStorage.setItem(GROUPS, JSON.stringify(list)); } catch (e) {}
  return list;
}
export async function loadPayer(code) {
  try {
    const current = await AsyncStorage.getItem(payerKey(code));
    if (current !== null) return current;
    const legacy = await AsyncStorage.getItem(legacyPayerKey(code));
    if (legacy !== null) {
      try { await AsyncStorage.setItem(payerKey(code), legacy); } catch (e) {}
    }
    return legacy;
  } catch (e) { return null; }
}
export async function savePayer(code, name) {
  try { await AsyncStorage.setItem(payerKey(code), name); } catch (e) {}
}

// Group codes skip look-alike characters (0/O, 1/I/L) so they are easy to read out and type.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function makeCode() {
  let s = '';
  for (let i = 0; i < 8; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return s;
}
export const cleanCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
export const fmtCode = (c) => (c ? c.slice(0, 4) + '-' + c.slice(4) : '');
