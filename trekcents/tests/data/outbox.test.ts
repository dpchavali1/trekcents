import {
  BACKOFF_CAP_MS,
  backoffMs,
  newOpStatus,
  statusLabel,
  transition,
  userStatus,
  type OpEvent,
  type OpStatus,
} from '../../src/data/outbox';

const run = (events: OpEvent[], s: OpStatus = newOpStatus()) => events.reduce(transition, s);
const syncing = () => run([{ type: 'READY' }, { type: 'SEND' }]);

describe('outbox state machine (TC-SYNC-002)', () => {
  test('happy path LOCAL_SAVED → PENDING_UPLOAD → SYNCING → SYNCED', () => {
    const s = run([{ type: 'READY' }, { type: 'SEND' }, { type: 'ACK' }]);
    expect(s).toMatchObject({ state: 'SYNCED', attempts: 1, lastErrorCode: null });
  });

  test('offline and transient failures go back to the queue with backoff', () => {
    const off = transition(syncing(), { type: 'FAIL', failure: { kind: 'offline' }, now: 100, random: 0 });
    expect(off).toMatchObject({ state: 'PENDING_UPLOAD', lastErrorCode: 'OFFLINE', nextAttemptAt: 100 + 1000 });
    const t = transition(syncing(), { type: 'FAIL', failure: { kind: 'transient', message: 'x' }, now: 0, random: 1 });
    expect(t).toMatchObject({ state: 'PENDING_UPLOAD', lastErrorCode: 'TRANSIENT', nextAttemptAt: 2000 });
  });

  test('rate limit honours retry-after and stays distinct from offline', () => {
    const s = transition(syncing(), { type: 'FAIL', failure: { kind: 'rate-limited', retryAfterMs: 60_000 }, now: 0, random: 0 });
    expect(s).toMatchObject({ state: 'PENDING_UPLOAD', lastErrorCode: 'RATE_LIMITED', nextAttemptAt: 60_000 });
  });

  test.each([
    [{ kind: 'permission-denied', message: 'no' } as const, 'PERMISSION_DENIED'],
    [{ kind: 'over-quota', message: 'quota' } as const, 'OVER_QUOTA'],
    [{ kind: 'conflict', message: 'changed' } as const, 'CONFLICT'],
    [{ kind: 'rejected', code: 'DELETED', message: 'gone' } as const, 'DELETED'],
  ])('%o needs attention and is never dropped', (failure, code) => {
    const s = transition(syncing(), { type: 'FAIL', failure, now: 0, random: 0 });
    expect(s).toMatchObject({ state: 'NEEDS_ATTENTION', lastErrorCode: code });
    expect(transition(s, { type: 'RETRY', now: 5 })).toMatchObject({ state: 'PENDING_UPLOAD', attempts: 0, nextAttemptAt: 5 });
  });

  test('relaunch recovers an interrupted send', () => {
    expect(transition(syncing(), { type: 'RECOVER' })).toMatchObject({ state: 'PENDING_UPLOAD', attempts: 1 });
  });

  test('invalid transitions throw', () => {
    expect(() => transition(newOpStatus(), { type: 'SEND' })).toThrow('LOCAL_SAVED + SEND');
    expect(() => run([{ type: 'READY' }, { type: 'SEND' }, { type: 'ACK' }, { type: 'RETRY', now: 0 }])).toThrow();
    expect(() => transition(newOpStatus(), { type: 'ACK' })).toThrow();
  });
});

describe('backoff', () => {
  test('grows exponentially, is jittered, never zero, and is capped', () => {
    expect(backoffMs(1, 0)).toBe(1000);
    expect(backoffMs(1, 1)).toBe(2000);
    expect(backoffMs(3, 0)).toBe(4000);
    expect(backoffMs(50, 0.999)).toBeLessThanOrEqual(BACKOFF_CAP_MS);
    expect(backoffMs(50, 0)).toBe(BACKOFF_CAP_MS / 2);
  });
});

describe('user status copy (spec 6.2)', () => {
  test('never claims the group has it before SYNCED', () => {
    expect(statusLabel(userStatus('LOCAL_SAVED'))).toBe('Saved on this phone · waiting to sync');
    expect(statusLabel(userStatus('PENDING_UPLOAD'))).toBe('Saved on this phone · waiting to sync');
    expect(statusLabel(userStatus('SYNCING'))).toBe('Syncing');
    expect(statusLabel(userStatus('SYNCED'))).toBe('Synced with group');
    expect(statusLabel('NEEDS_ATTENTION', 'This expense was deleted')).toBe('Could not sync: This expense was deleted');
  });
});
