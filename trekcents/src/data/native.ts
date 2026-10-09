// Device wiring for the data layer: expo-sqlite + expo-crypto (ADR-001).
import * as Crypto from 'expo-crypto';
import * as SQLite from 'expo-sqlite';
import { migrate } from './db';
import { serialized, type DataDeps, type SqlDb } from './sql';

export const DB_NAME = 'trekcents-v2.db';

export async function openAppDatabase(name = DB_NAME): Promise<SqlDb> {
  const native = await SQLite.openDatabaseAsync(name);
  // WAL survives process kill; FULL also flushes each commit so a power cut
  // right after "Saved on this phone" does not lose it.
  await native.execAsync('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
  const db = serialized(native);
  await migrate(db);
  return db;
}

export const nativeDeps: DataDeps = {
  uuid: () => Crypto.randomUUID(),
  sha256Hex: (text) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text),
  now: () => Date.now(),
};
