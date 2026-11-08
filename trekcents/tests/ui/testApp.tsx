// Renders real screens over the real SQLite repo (node:sqlite harness), with
// the cloud and native-only modules replaced. Import this file first.
import React, { useMemo, useState, type ReactNode } from 'react';
import { createGroupActions } from '../../src/data/groupActions';
import { clearAllDrafts } from '../../src/features/expenses/entryDraft';
import { createGroupStore } from '../../src/data/groups';
import { createCaptureRepo } from '../../src/data/captureDrafts';
import { createRepo } from '../../src/data/repo';
import { FeedHealth } from '../../src/data/feedHealth';
import type { SessionDeps } from '../../src/data/session';
import { AppDataTestProvider, type AppData } from '../../src/features/app/AppData';
import { resetPhoneIdentity } from '../../src/features/app/switchDeps';
import { ThemeProvider } from '../../src/theme';
import { fakeCaptureFiles, type FakeCaptureFiles } from '../data/captureFiles';
import { openTestDb, seedGroup, testDeps, type TestDb } from '../data/harness';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true },
  usePathname: () => '/',
}));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../../src/data/cloud', () => ({
  getCloud: () => null,
  apiBaseUrl: () => 'https://api.example.test',
  cloudCall: () => mockCloud.call,
  cloudEmailSignIn: () => mockCloud.emailSignIn,
  cloudSessionDeps: () => null,
  cloudPollApi: () => null,
  recoverCloudAccount: jest.fn(),
  cloudCredentials: () => mockCredentials,
  cloudRevokeSession: () => mockCloud.revokeSession,
  nativeKillSwitch: { read: async () => null, write: async () => undefined, fetchConfig: async () => { throw new Error('offline'); } },
}));
jest.mock('../../src/data/native', () => ({}));
// The device file store is replaced per test by an in-memory one (see makeApp).
jest.mock('../../src/data/captureFiles', () => ({ nativeCaptureFiles: {} }));
jest.mock('../../src/data/pushNative', () => ({ nativePush: {}, onNotificationOpen: () => () => undefined, dismissNotifications: async () => undefined }));
// Covered in tests/data/poller.test.ts.
jest.mock('../../src/data/poller', () => ({ startPoller: jest.fn() }));
jest.mock('../../src/data/receiptFiles', () => ({
  prepareReceipt: jest.fn(),
  ReceiptTooLargeError: class extends Error {},
  uploadReceiptFile: jest.fn(),
  nativeReceiptFiles: { list: async () => [], remove: async () => undefined },
}));

// The phone's two credential slots (see src/data/wipe.ts). Recovery tests stage the recovered account here.
// Set by a test that needs the server; reset to none by makeApp.
export const mockCloud: { call: ((name: string, data?: unknown) => Promise<unknown>) | null; emailSignIn: { start(email: string): Promise<void>; verify(email: string, code: string): Promise<string> } | null; revokeSession: (() => Promise<void>) | null } = { call: null, emailSignIn: null, revokeSession: null };

export const mockCredentials = {
  current: 'u1' as string | null,
  staged: null as string | null,
  currentUid: async () => mockCredentials.current,
  stagedUid: async () => mockCredentials.staged,
  commitStaged: async () => { if (mockCredentials.staged) mockCredentials.current = mockCredentials.staged; mockCredentials.staged = null; },
  forget: async () => { mockCredentials.current = null; mockCredentials.staged = null; },
};

export interface Harness {
  db: TestDb;
  captureFiles: FakeCaptureFiles;
  app: Omit<AppData, 'version' | 'changed'>;
  wrapper: (props: { children: ReactNode }) => React.JSX.Element;
}

export async function makeApp(opts: { call?: (name: string, data: unknown) => Promise<unknown>; role?: 'owner' | 'editor' | 'viewer' } = {}): Promise<Harness> {
  mockCredentials.current = 'u1'; mockCredentials.staged = null;
  mockCloud.call = null; mockCloud.emailSignIn = null; mockCloud.revokeSession = null;
  await clearAllDrafts(); // an unsaved expense from the previous test would reopen in this one
  const db = await openTestDb();
  const deps = testDeps();
  const repo = createRepo(db, deps);
  const captureFiles = fakeCaptureFiles();
  const captures = createCaptureRepo(db, captureFiles, deps);
  const groups = createGroupStore(db, repo, deps);
  await seedGroup(repo);
  await groups.upsertMembership('u1', 'g1', opts.role ?? 'owner', false);
  const session: SessionDeps = { currentUid: async () => 'u1', signInAnonymously: async () => 'u1' };
  const actions = createGroupActions({ session, call: opts.call ?? null, repo, groups, now: deps.now, uuid: deps.uuid });
  const app = { db, repo, captures, groups, actions, deps, uid: 'u1', feedHealth: new FeedHealth(), adoptUid: () => undefined, dropUid: () => undefined, sync: () => undefined, withSyncPaused: async <T,>(task: () => Promise<T>) => task(), focusGroup: () => undefined, cloudConfigured: true,
    eraseFailed: false, setEraseFailed: (_failed: boolean) => undefined,
    // Like the provider after an in-app deletion; a launch-time failure is faked per test.
    retryErase: () => resetPhoneIdentity(db, deps.now, null),
    deletionPending: false, setDeletionPending: (_pending: boolean) => undefined };

  // Bumps `version` like the real provider, so screens re-read SQLite. `eraseFailed` is state too; app.setEraseFailed
  // is told about each change (tests may replace it with a spy).
  function Wrapper({ children }: { children: ReactNode }) {
    const [version, setVersion] = useState(0);
    const [eraseFailed, setErase] = useState(app.eraseFailed);
    const [deletionPending, setPending] = useState(app.deletionPending);
    const value = useMemo<AppData>(() => ({ ...app, version, changed: () => setVersion((v) => v + 1), eraseFailed,
      setEraseFailed: (f: boolean) => { app.setEraseFailed(f); setErase(f); }, deletionPending,
      setDeletionPending: (p: boolean) => { app.setDeletionPending(p); setPending(p); } }), [version, eraseFailed, deletionPending]);
    return (
      <ThemeProvider scheme="light">
        <AppDataTestProvider value={value}>{children}</AppDataTestProvider>
      </ThemeProvider>
    );
  }
  return { db, captureFiles, app, wrapper: Wrapper };
}
