import {
  cloudErrorMessage,
  ensureSession,
  runCloudCommand,
  toCommandErrorCode,
  type SessionDeps,
} from '../../src/data/session';

const fail = (code: string, details?: unknown) =>
  Object.assign(new Error('x'), { code, ...(details ? { details } : {}) });

function deps(over: Partial<SessionDeps> = {}): SessionDeps {
  return {
    currentUid: async () => null,
    signInAnonymously: async () => 'uid-new',
    ...over,
  };
}

describe('AT-037 no-auth first run, new group attempt', () => {
  test('offline first run: sign-in fails, command never runs, OFFLINE reported', async () => {
    const call = jest.fn(async () => 'group-1');
    const r = await runCloudCommand(
      deps({ signInAnonymously: async () => Promise.reject(fail('auth/network-request-failed')) }),
      call,
    );
    expect(r).toEqual({ ok: false, code: 'OFFLINE' });
    expect(call).not.toHaveBeenCalled();
    expect(cloudErrorMessage('OFFLINE')).toMatch(/needs internet, and nothing was changed/);
  });

  test('sign-in refused: AUTH_REQUIRED, command never runs', async () => {
    const call = jest.fn(async () => 'group-1');
    const r = await runCloudCommand(
      deps({ signInAnonymously: async () => Promise.reject(fail('auth/operation-not-allowed')) }),
      call,
    );
    expect(r).toEqual({ ok: false, code: 'AUTH_REQUIRED' });
    expect(call).not.toHaveBeenCalled();
  });

  test('signed in but the server call fails: no success reported', async () => {
    const r = await runCloudCommand(deps({ currentUid: async () => 'u1' }), async () => {
      throw fail('functions/unavailable');
    });
    expect(r).toEqual({ ok: false, code: 'OFFLINE' });
  });

  test('a timeout or dropped connection after sending does not claim nothing changed', async () => {
    for (const code of ['timeout', 'network-error']) {
      const r = await runCloudCommand(deps({ currentUid: async () => 'u1' }), async () => {
        throw fail(code);
      });
      expect(r).toEqual({ ok: false, code: 'OFFLINE', reason: 'NOT_CONFIRMED' });
      if (r.ok) throw new Error('expected failure');
      const text = cloudErrorMessage(r.code, r.reason);
      expect(text).not.toMatch(/nothing was changed/);
      expect(text).toMatch(/may or may not have been saved/);
    }
  });

  test('a call that never settles never reports success (no timeout-as-success)', async () => {
    let settled = false;
    void runCloudCommand(deps({ currentUid: async () => 'u1' }), () => new Promise(() => {})).then(
      () => (settled = true),
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(settled).toBe(false);
  });

  test('build without a Firebase project: NOT_CONFIGURED', async () => {
    expect(await ensureSession(null)).toEqual({ ok: false, code: 'NOT_CONFIGURED' });
  });

  test('success only when the server call resolves, with the restored uid', async () => {
    const signIn = jest.fn(async () => 'uid-new');
    const r = await runCloudCommand(
      deps({ currentUid: async () => 'uid-old', signInAnonymously: signIn }),
      async (uid) => `created-by-${uid}`,
    );
    expect(r).toEqual({ ok: true, value: 'created-by-uid-old' });
    expect(signIn).not.toHaveBeenCalled(); // persisted user reused, not replaced
  });
});

describe('toCommandErrorCode', () => {
  test('typed server details win over the transport code', () => {
    expect(toCommandErrorCode(fail('functions/permission-denied', { code: 'ACCESS_REVOKED' }))).toBe(
      'ACCESS_REVOKED',
    );
  });
  test('unknown errors are rethrown, not relabelled', () => {
    expect(() => toCommandErrorCode(new Error('boom'))).toThrow('boom');
  });
});

describe('error reasons', () => {
  const ok = deps({ currentUid: async () => 'u1' });

  test('a known reason travels with the code and picks its own message', async () => {
    const r = await runCloudCommand(ok, async () => {
      throw fail('functions/failed-precondition', { code: 'NOT_ELIGIBLE', reason: 'OWNER_ACTIVE_RECENTLY' });
    });
    expect(r).toEqual({ ok: false, code: 'NOT_ELIGIBLE', reason: 'OWNER_ACTIVE_RECENTLY' });
    if (r.ok) throw new Error('expected failure');
    expect(cloudErrorMessage(r.code, r.reason)).toMatch(/two weeks/);
  });

  test('an unknown reason (newer worker) falls back to the code text', async () => {
    const r = await runCloudCommand(ok, async () => {
      throw fail('functions/failed-precondition', { code: 'NOT_ELIGIBLE', reason: 'SOMETHING_NEW' });
    });
    expect(r).toEqual({ ok: false, code: 'NOT_ELIGIBLE' });
    expect(Object.keys(r)).not.toContain('reason');
  });

  test('every reason has its own message, translated into Hindi and Telugu', () => {
    const resources = require('../../src/i18n/resources.json') as Record<string, { hi?: string; te?: string }>;
    const { ERROR_REASONS } = require('../../src/domain/commandErrors') as typeof import('../../src/domain/commandErrors');
    const { reasonMessage } = require('../../src/data/session') as typeof import('../../src/data/session');
    for (const reason of ERROR_REASONS) {
      const text = reasonMessage(reason);
      expect([reason, resources[text]?.hi && resources[text]?.te ? 'translated' : 'missing']).toEqual([reason, 'translated']);
    }
  });

  test('offline wording fits every action, not just creating a group', () => {
    expect(cloudErrorMessage('OFFLINE')).not.toMatch(/Creating or joining/);
    expect(cloudErrorMessage('SERVICE_BUSY')).not.toMatch(/try again shortly/);
  });
});
