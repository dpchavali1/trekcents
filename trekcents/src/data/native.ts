// Device wiring for the data layer: expo-sqlite + expo-crypto (ADR-001).
import * as Crypto from 'expo-crypto';
import * as SQLite from 'expo-sqlite';
import { appStorage } from './cloud';
import { migrate } from './db';
import { serialized, type DataDeps, type SqlDb } from './sql';

// Keyed by environment, so staging and production builds on one device keep separate data (./environment).
export async function openAppDatabase(name = appStorage.database): Promise<SqlDb> {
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
