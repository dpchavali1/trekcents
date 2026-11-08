// Wires the T04–T08 data layer into the UI. Screens read SQLite only, and
// re-read whenever `version` changes: after a local save, a sync pass, or a
// listener snapshot. Nothing here reports success the server didn't give.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { router } from 'expo-router';
import { AppState } from 'react-native';
import { JoinBanner } from './JoinBanner';
import { cloudAuthHeaders, cloudCall, cloudPollApi, cloudReleasePush, cloudSessionDeps, getCloud, nativeKillSwitch } from '../../data/cloud';
import Constants from 'expo-constants';
import { applyCachedKillList, keepKillListFresh } from '../../config/killSwitch';
import { isUpdateRequired } from '../../config/minVersion';
import { LOCAL_UID } from '../../data/sample';
import { reportDiagnostic } from '../../data/diagnostics';
import { onReconnect, reachedServer, recordSync, syncOutcome } from '../../data/syncStatus';
import { createOutboxSend } from '../../data/expenseTransport';
import { createGroupActions, type GroupActions } from '../../data/groupActions';
import { createGroupStore, type GroupStore } from '../../data/groups';
import { startPoller, type Poller } from '../../data/poller';
import { FeedHealth } from '../../data/feedHealth';
import { createCursorStore, createMemberWatch } from '../../data/syncCursor';
import { nativeDeps, openAppDatabase } from '../../data/native';
import { rememberPushBinding, releaseStalePushBinding, startPushRegistration } from '../../data/push';
import { nativePush, onNotificationOpen } from '../../data/pushNative';
import { createReceiptTransport, createReceiptWorker, sweepReceiptFiles } from '../../data/receipts';
import { nativeReceiptFiles, uploadReceiptFile } from '../../data/receiptFiles';
import { createCaptureRepo, type CaptureRepo } from '../../data/captureDrafts';
import { nativeCaptureFiles } from '../../data/captureFiles';
import { createRepo, type Repo } from '../../data/repo';
import type { DataDeps, SqlDb } from '../../data/sql';
import { createSyncWorker, recoverInterrupted } from '../../data/sync';
import { claimProfile, launchProfile, pendingDeletion, reconcileProfile } from '../../data/wipe';
import { loadFaults } from '../../data/faultSwitch';
import { draftFromSample } from '../expenses/itemizeForm';
import { rememberItems } from '../expenses/itemMemory';
import { phoneItemStore } from '../expenses/itemStore';
import { nativeSwitchDeps, resetPhoneIdentity } from './switchDeps';

// Retry cadence while the app is open; the outbox's own backoff decides
// what is actually due, so most passes send nothing.
const SYNC_INTERVAL_MS = 15_000;
// Remote kill list / minimum version: re-read while open, and on foreground unless fetched in the last minute.
const CONFIG_REFRESH_MS = 15 * 60_000;
const CONFIG_WAKE_GAP_MS = 60_000;

export interface AppData {
  db: SqlDb;
  repo: Repo;
  // Saved-for-later captures (Inbox). Not accounting data; scoped by owner uid on every call.
  captures: CaptureRepo;
  groups: GroupStore;
  actions: GroupActions;
  deps: DataDeps;
  uid: string | null;
  /** Incoming Worker feed status; account-scoped and separate from outgoing operation acknowledgments. */
  feedHealth: FeedHealth;
  // After a create/join signed this phone in.
  adoptUid(uid: string): void;
  // After "Reset MoniSplit on this phone" deleted the cloud identity: stop syncing as that user.
  dropUid(): void;
  // The account was deleted on the server but this phone's copy of its data couldn't be fully erased: ErasePendingGate
  // shows only the retry screen until it is. Not persisted: the switch journal finishes the erase at the next launch.
  // Also set at launch when that erase fails again (the app then runs as no account until it works).
  eraseFailed: boolean;
  setEraseFailed(failed: boolean): void;
  // ErasePendingGate's retry: a reset after an in-app deletion, or the launch step (finishing whatever switch is
  // journaled, which may keep a staged account) when the erase failed at launch. Throws while the erase still fails.
  retryErase(): Promise<void>;
  // A deletion was asked of the server with no answer yet (journaled 'deleting', ../../data/accountDeletion), from this run
  // or one the app was killed in: DeletionPendingGate finishes or drops it before anything else opens.
  deletionPending: boolean;
  setDeletionPending(pending: boolean): void;
  version: number;
  changed(): void;
  // Run the outbox and photo queues now (after a save, on foreground).
  sync(): void;
  // Stop new sync work and wait for existing writes before deleting local data.
  withSyncPaused<T>(task: () => Promise<T>): Promise<T>;
  // The group screen being viewed polls fast; null (Home) goes back to the idle rate.
  focusGroup(groupId: string | null): void;
  cloudConfigured: boolean;
}

const Ctx = createContext<AppData | null>(null);

export function useAppData(): AppData {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAppData outside AppDataProvider');
  return v;
}

// Re-runs `load` whenever the data version changes.
export function useLive<T>(load: (app: AppData) => Promise<T>, deps: readonly unknown[]): { value: T | undefined; error: Error | null; retry: () => void } {
  const app = useAppData();
  // Bumped by `retry` to run the load again after a failure (an inline Try again).
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const keys = [app.db, app.uid, ...deps];
  const same = (previous: readonly unknown[]) => keys.length === previous.length && keys.every((key, i) => Object.is(key, previous[i]));
  const [state, setState] = useState<{ keys: readonly unknown[]; value: T | undefined; error: Error | null }>({ keys, value: undefined, error: null });
  useEffect(() => {
    let live = true;
    load(app).then(
      (value) => live && setState({ keys, value, error: null }),
      (error: Error) => live && setState((s) => ({ keys, value: same(s.keys) ? s.value : undefined, error })),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.db, app.version, app.uid, attempt, ...deps]);
  // Preserve data during ordinary refreshes, but never show a different account or group's previous result.
  return same(state.keys) ? { value: state.value, error: state.error, retry } : { value: undefined, error: null, retry };
}

type Boot = { kind: 'loading' } | { kind: 'failed'; error: Error } | { kind: 'ready'; db: SqlDb; uid: string | null };

export function AppDataProvider({ children, fallback, updateRequired }: { children: ReactNode; fallback: (error: Error | null) => ReactNode; updateRequired?: ReactNode }) {
  const [boot, setBoot] = useState<Boot>({ kind: 'loading' });
  const [mustUpdate, setUpdateRequired] = useState(false);
  const [uid, setUid] = useState<string | null>(null);
  // A new identity never inherits previous account/group freshness, even for coincidentally identical IDs.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- uid is the key: each account gets a fresh tracker
  const feedHealth = useMemo(() => new FeedHealth(), [uid]);
  const [eraseFailed, setEraseFailed] = useState(false);
  const [deletionPending, setDeletionPending] = useState(false);
  const [version, setVersion] = useState(0);
  // The erase failed at launch: ErasePendingGate's retry re-runs the launch step, not a reset.
  const launchErase = useRef(false);
  const changed = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let live = true;
    let stopConfig = () => {};
    (async () => {
      // Last known remote switch-offs apply before the first screen; the fresh list follows in the background.
      await applyCachedKillList(nativeKillSwitch);
      stopConfig = keepKillListFresh(
        { ...nativeKillSwitch, onConfig: (data) => { if (live && isUpdateRequired(Constants.expoConfig?.version, data)) setUpdateRequired(true); } },
        { intervalMs: CONFIG_REFRESH_MS, minGapMs: CONFIG_WAKE_GAP_MS, onWake: (wake) => {
          // Foreground, or the network back after an offline sync pass (review finding 14).
          const sub = AppState.addEventListener('change', (s) => { if (s === 'active') wake(); });
          const stopReconnect = onReconnect(wake);
          return () => { sub.remove(); stopReconnect(); };
        } },
      );
      if (!live) stopConfig();
      const db = await openAppDatabase();
      // A send cut off by the last app exit goes back to the queue.
      await recoverInterrupted(db, nativeDeps.now());
      // Restore, never mint: a new anonymous uid would orphan the old one's
      // groups. Signing in happens on the first create/join (spec 3.1).
      // Debug builds: a fault armed before a restart applies to the erase below (device check of the launch retry).
      await loadFaults();
      // First finish or drop an interrupted identity switch; another account's data is never opened (identity I9). If
      // its erase fails, boot still succeeds as no account behind ErasePendingGate, which retries this step.
      const { uid: restored, eraseFailed: failed } = await launchProfile(nativeSwitchDeps(db, nativeDeps.now), getCloud() ? null : LOCAL_UID);
      // A deletion with no answer: finished or dropped by DeletionPendingGate. Without an account there is nothing to delete.
      // Only this account's own deletion: one journaled as another account is dropped, never replayed. Not looked at
      // while the erase is pending (uid null would drop it); the retry does it with the account it settles on.
      const deleting = failed ? null : await pendingDeletion(db, restored);
      if (live) {
        launchErase.current = failed;
        setEraseFailed(failed);
        setDeletionPending(!!deleting);
        setUid(restored);
        setBoot({ kind: 'ready', db, uid: restored });
      }
    })().catch((error: Error) => live && setBoot({ kind: 'failed', error }));
    return () => {
      live = false;
      stopConfig();
    };
  }, []);

  const core = useMemo(() => {
    if (boot.kind !== 'ready') return null;
    const repo = createRepo(boot.db, nativeDeps);
    const groups = createGroupStore(boot.db, repo, nativeDeps);
    const actions = createGroupActions({ session: cloudSessionDeps(), call: cloudCall(), authHeaders: cloudAuthHeaders(), repo, groups, now: nativeDeps.now, uuid: nativeDeps.uuid,
      rememberSampleItems: (expenseId, items, currencyCode) => rememberItems(phoneItemStore, expenseId, draftFromSample(items, currencyCode)) });
    const captures = createCaptureRepo(boot.db, nativeCaptureFiles, nativeDeps);
    return { db: boot.db, repo, captures, groups, actions };
  }, [boot]);

  // Capture Inbox housekeeping on every start: lapsed drafts (30 days), then files no row owns. Best effort; a failure
  // only means the next start tries again, and expired drafts are hidden from the list in the meantime.
  useEffect(() => {
    if (!core) return;
    void core.captures.purgeExpired().then(() => core.captures.purgeOrphans()).catch((e: unknown) => reportDiagnostic('capture_cleanup_failed', e));
  }, [core]);

  // A draft whose expense was saved but which was never marked added (killed between the two steps) is finished here,
  // so it neither lingers in the Inbox nor counts toward the 100-draft limit until someone happens to reopen it.
  useEffect(() => {
    if (!core || !uid) return;
    void core.captures.reconcile(uid).then((n) => { if (n > 0) setVersion((v) => v + 1); }).catch((e: unknown) => reportDiagnostic('capture_reconcile_failed', e));
  }, [core, uid]);

  // Identity isolation item 10: a push binding a previous account left on this phone (reset or switched, maybe
  // offline at the time) is released once the server answers; retried on each foreground until it goes through.
  useEffect(() => {
    const release = cloudReleasePush();
    if (!core || !release) return;
    const run = () => void releaseStalePushBinding(core.db, uid, release).catch(() => undefined);
    run();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') run(); });
    return () => sub.remove();
  }, [core, uid]);

  // Workers and listeners run per signed-in account.
  const [joined, setJoined] = useState<{ groupId: string; name: string } | null>(null);
  useEffect(() => {
    if (!joined) return;
    const timer = setTimeout(() => setJoined(null), 15_000);
    return () => clearTimeout(timer);
  }, [joined]);
  const syncRef = useRef<() => void>(() => undefined);
  const listenersRef = useRef<Poller | null>(null);
  const shutdownRef = useRef<() => Promise<void>>(async () => {});
  const [syncGeneration, setSyncGeneration] = useState(0);
  useEffect(() => {
    if (!core || !uid || mustUpdate) return; // an unsupported build stays quiet: cleanup below stops polling and uploads
    const call = cloudCall();
    const pollApi = cloudPollApi();
    let stopped = false;
    let foreground = AppState.currentState === 'active';
    const active = () => !stopped && foreground;
    const worker = call
      ? createSyncWorker(core.db, { uid, send: createOutboxSend(call), now: nativeDeps.now, random: Math.random }, active)
      : null;
    const receipts = call ? createReceiptTransport(call, uploadReceiptFile) : null;
    const photoWorker = receipts ? createReceiptWorker(
      core.db, { uid, transport: receipts, now: nativeDeps.now, random: Math.random },
      (e) => reportDiagnostic('receipt_sync_failed', e), active,
    ) : null;

    const run = () => {
      if (!active() || !worker) return;
      worker
        .trigger()
        .then(async (ops) => {
          // Photos only upload once their expense is on the server.
          const photos = active() ? await photoWorker?.trigger() : undefined;
          recordSync(syncOutcome(ops, photos), nativeDeps.now(), reachedServer(ops, photos));
        })
        .catch((e: unknown) => { recordSync('failed', nativeDeps.now()); reportDiagnostic('sync_failed', e); })
        .finally(() => {
          if (stopped) return;
          changed();
          listenersRef.current?.poll(); // pick up our own acked writes and anyone else's
        });
    };
    syncRef.current = run;

    const sweeping = sweepReceiptFiles(core.db, nativeReceiptFiles, nativeDeps.now()).catch((e: unknown) => reportDiagnostic('receipt_cleanup_failed', e));
    const watch = createMemberWatch(core.db);
    if (pollApi) {
      listenersRef.current = startPoller(pollApi, {
        membership: (g, role, revoked) => core.groups.upsertMembership(uid, g, role, revoked),
        members: async (g, count) => {
          if ((await watch.observe(g, count)) === 0) return;
          const name = (await core.groups.homeCards(uid)).find((c) => c.groupId === g)?.name;
          if (!stopped && name) setJoined({ groupId: g, name });
        },
        activeGroupIds: () => core.groups.activeGroupIds(uid),
        goneFromServer: (g) => core.groups.goneFromServer(uid, g),
        group: (g, doc) => core.repo.upsertServerGroup(g, doc),
        participant: (g, doc) => core.repo.upsertServerParticipant(g, doc),
        expense: (doc) => core.repo.upsertServerExpense(doc),
        receipt: (g, doc) => core.repo.upsertServerReceipt(g, doc),
        category: (g, doc) => core.repo.upsertServerCategory(g, doc),
        categoryOverride: (g, doc) => core.repo.upsertServerCategoryOverride(g, doc),
        recurring: (g, doc) => core.repo.upsertServerRecurring(g, doc),
        receiptRemoved: (g, id) => core.repo.removeServerReceipt(g, id),
        requestResolved: (g, doc) => core.repo.applyRequestResolved(g, doc),
        feedCompleted: (g, at) => feedHealth.succeeded(g, at),
        feedFailed: (g) => feedHealth.failed(g),
        changed,
        // Access loss shows through /me/groups (revoked); log the rest.
        error: (_where, e) => {
          if (e.code !== 'permission-denied') reportDiagnostic('listener_failed', e);
        },
      }, createCursorStore(core.db), undefined, foreground);
    }
    const poller = listenersRef.current;
    poller?.setActive(foreground);
    const push = call
      ? startPushRegistration(call, nativePush, (e) => reportDiagnostic('push_register_failed', e), (token) => rememberPushBinding(core.db, { token, uid }))
      : null;
    const stopPush = () => push?.();
    // The server opens a reference only for this account while it still has access; anything else just opens the app.
    const stopOpen = call ? onNotificationOpen((ref) => {
      call('v2OpenPushRef', { ref }).then((r) => {
        const g = (r as { groupId?: unknown } | null)?.groupId;
        if (!stopped && typeof g === 'string') router.push({ pathname: '/group/[id]', params: { id: g } });
      }).catch(() => undefined);
    }) : () => {};
    run();
    const timer = setInterval(run, SYNC_INTERVAL_MS);
    const sub = AppState.addEventListener('change', (s) => {
      foreground = s === 'active';
      listenersRef.current?.setActive(s === 'active');
      if (s === 'active') {
        run();
        push?.retry();
      }
    });
    const stop = () => {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      sub.remove();
      stopPush();
      stopOpen();
      poller?.stop();
      listenersRef.current = null;
      syncRef.current = () => undefined;
    };
    shutdownRef.current = async () => {
      stop();
      await Promise.allSettled([worker?.settled(), photoWorker?.settled(), poller?.settled(), sweeping]);
    };
    return stop;
  }, [core, uid, changed, feedHealth, syncGeneration, mustUpdate]);

  // Membership changes (create, join, remove) also re-pick the followed groups.
  const notify = useCallback(() => {
    listenersRef.current?.refresh();
    changed();
  }, [changed]);
  const db = core?.db;
  const adoptUid = useCallback(
    (u: string) => {
      // If this write is lost, the next launch records the account the same way.
      if (db) void claimProfile(db, u).catch(() => undefined);
      setUid(u);
      notify();
    },
    [db, notify],
  );
  const dropUid = useCallback(() => {
    setUid(null);
    changed();
  }, [changed]);
  const retryErase = useCallback(async () => {
    if (!db) return;
    if (!launchErase.current) {
      await resetPhoneIdentity(db, nativeDeps.now, null);
      return;
    }
    const { uid: restored } = await reconcileProfile(nativeSwitchDeps(db, nativeDeps.now), getCloud() ? null : LOCAL_UID);
    const deleting = await pendingDeletion(db, restored);
    launchErase.current = false;
    setDeletionPending(!!deleting);
    setUid(restored);
  }, [db]);
  const sync = useCallback(() => syncRef.current(), []);
  const withSyncPaused = useCallback(async <T,>(task: () => Promise<T>): Promise<T> => {
    await shutdownRef.current();
    try { return await task(); }
    finally { setSyncGeneration((v) => v + 1); }
  }, []);
  const focusGroup = useCallback((g: string | null) => listenersRef.current?.setFocus(g), []);

  const value = useMemo<AppData | null>(
    () =>
      core && {
        ...core,
        deps: nativeDeps,
        uid,
        feedHealth,
        adoptUid,
        dropUid,
        eraseFailed,
        setEraseFailed,
        retryErase,
        deletionPending,
        setDeletionPending,
        version,
        changed: notify,
        sync,
        withSyncPaused,
        focusGroup,
        cloudConfigured: getCloud() !== null,
      },
    [core, uid, feedHealth, eraseFailed, deletionPending, version, adoptUid, dropUid, retryErase, notify, sync, withSyncPaused, focusGroup],
  );

  if (mustUpdate && updateRequired) return <>{updateRequired}</>;
  if (!core) return <>{fallback(boot.kind === 'failed' ? boot.error : null)}</>;
  return (
    <Ctx.Provider value={value}>
      {children}
      {joined ? (
        <JoinBanner
          groupName={joined.name}
          onOpen={() => { const g = joined.groupId; setJoined(null); router.push({ pathname: '/group/[id]', params: { id: g } }); }}
          onDismiss={() => setJoined(null)}
        />
      ) : null}
    </Ctx.Provider>
  );
}

// For component tests: provide a ready-made AppData.
export function AppDataTestProvider({ value, children }: { value: AppData; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
