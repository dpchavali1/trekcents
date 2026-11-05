import { applyCachedKillList, keepKillListFresh, refreshKillList } from '../../src/config/killSwitch';
import { isEnabled, parseKillList, setRemoteOff } from '../../src/config/features';

afterEach(() => setRemoteOff([]));

function memory(initial: string | null = null) {
  let value = initial;
  return { read: async () => value, write: async (v: string) => { value = v; }, get: () => value };
}

test('the kill list keeps only known feature names', () => {
  expect(parseKillList(['smartParserV2', 'bogus', 7, 'toString', 'expenseSearch'])).toEqual(['smartParserV2', 'expenseSearch']);
  expect(parseKillList('smartParserV2')).toEqual([]);
  expect(parseKillList(null)).toEqual([]);
});

test('the server can switch a feature off but never on', () => {
  expect(isEnabled('smartParserV2')).toBe(true);
  setRemoteOff(['smartParserV2', 'recurringExpenses']);
  expect(isEnabled('smartParserV2')).toBe(false);
  expect(isEnabled('recurringExpenses')).toBe(false);
  setRemoteOff([]);
  expect(isEnabled('smartParserV2')).toBe(true);
  expect(isEnabled('recurringExpenses')).toBe(true);
});

test('a feature off in the build stays off whatever the server sends', () => {
  jest.isolateModules(() => {
    process.env.EXPO_PUBLIC_FEATURES = '-recurringExpenses';
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- fresh module per env
    const f = require('../../src/config/features') as typeof import('../../src/config/features');
    delete process.env.EXPO_PUBLIC_FEATURES;
    expect(f.isEnabled('recurringExpenses')).toBe(false);
    f.setRemoteOff(['smartParserV2']);
    expect(f.isEnabled('recurringExpenses')).toBe(false);
    f.setRemoteOff([]);
    expect(f.isEnabled('recurringExpenses')).toBe(false); // an empty list enables nothing
    expect(f.isEnabled('smartParserV2')).toBe(true);
  });
});

test('a fetched list is applied and cached; the cache is applied on the next start', async () => {
  const store = memory();
  await refreshKillList({ ...store, fetchConfig: async () => ({ featuresOff: ['smartParserV2', 'bogus'] }) });
  expect(isEnabled('smartParserV2')).toBe(false);
  expect(store.get()).toBe('["smartParserV2"]');

  setRemoteOff([]); // a fresh start
  await applyCachedKillList(store);
  expect(isEnabled('smartParserV2')).toBe(false);
});

test('offline or a bad reply keeps the last list; an empty list turns it back on', async () => {
  const store = memory('["smartParserV2"]');
  await applyCachedKillList(store);
  await refreshKillList({ ...store, fetchConfig: async () => { throw new Error('offline'); } });
  await refreshKillList({ ...store, fetchConfig: async () => '<html>proxy error</html>' });
  await refreshKillList({ ...store, fetchConfig: async () => null });
  expect(isEnabled('smartParserV2')).toBe(false);
  expect(store.get()).toBe('["smartParserV2"]');

  await refreshKillList({ ...store, fetchConfig: async () => ({ featuresOff: [] }) });
  expect(isEnabled('smartParserV2')).toBe(true);
  expect(store.get()).toBe('[]');
});

test('a corrupt cache or failing storage never throws and switches nothing off', async () => {
  await applyCachedKillList(memory('{not json'));
  await applyCachedKillList({ read: async () => { throw new Error('storage'); } });
  expect(isEnabled('smartParserV2')).toBe(true);
  await refreshKillList({ write: async () => { throw new Error('full'); }, fetchConfig: async () => ({ featuresOff: ['smartParserV2'] }) });
  expect(isEnabled('smartParserV2')).toBe(false); // still applied for this run
});

test('a running client picks up a switch-off on wake and on the interval, without a restart', async () => {
  jest.useFakeTimers();
  try {
    let off: string[] = [];
    let fetches = 0;
    let wake = () => {};
    let clock = 0;
    const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
    const stop = keepKillListFresh(
      { write: async () => {}, fetchConfig: async () => { fetches++; return { featuresOff: off }; } },
      { intervalMs: 900_000, minGapMs: 60_000, now: () => clock, onWake: (w) => { wake = w; return () => { wake = () => {}; }; } },
    );
    await flush();
    expect(fetches).toBe(1);
    expect(isEnabled('smartParserV2')).toBe(true);

    off = ['smartParserV2']; // the operator switches it off while the app is open
    clock = 30_000; wake(); await flush();
    expect(fetches).toBe(1); // a wake right after a fetch is skipped
    clock = 61_000; wake(); await flush();
    expect(fetches).toBe(2);
    expect(isEnabled('smartParserV2')).toBe(false);

    off = [];
    clock = 961_000; jest.advanceTimersByTime(900_000); await flush();
    expect(fetches).toBe(3);
    expect(isEnabled('smartParserV2')).toBe(true);

    stop();
    jest.advanceTimersByTime(900_000); wake(); await flush();
    expect(fetches).toBe(3);
  } finally {
    jest.useRealTimers();
  }
});
