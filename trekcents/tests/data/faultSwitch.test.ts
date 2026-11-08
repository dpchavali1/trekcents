// Hardening step 5: the storage fault switch counts down in debug builds and can never arm in a release build.
type FaultSwitch = typeof import('../../src/data/faultSwitch');

// One store for every load below, like the phone's storage across restarts.
const mockStore = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: async (k: string) => mockStore.get(k) ?? null,
  setItem: async (k: string, v: string) => { mockStore.set(k, v); },
}));

function load(dev: boolean): FaultSwitch {
  const g = globalThis as { __DEV__?: boolean };
  const was = g.__DEV__;
  g.__DEV__ = dev;
  try {
    let mod!: FaultSwitch;
    jest.isolateModules(() => { mod = require('../../src/data/faultSwitch'); });
    return mod;
  } finally { g.__DEV__ = was; }
}

test('debug build: each armed failure is used up once', () => {
  const f = load(true);
  expect(f.takeFault('erase')).toBe(false);
  f.armFault('erase', 2);
  expect(f.armedFault('erase')).toBe(2);
  expect([f.takeFault('erase'), f.takeFault('erase'), f.takeFault('erase')]).toEqual([true, true, false]);
  expect(f.armedFault('erase')).toBe(0);
});

// Open item 4: the launch-time erase retry has to be forced on a device, so an armed count survives a restart.
test('debug build: the armed count survives a restart', async () => {
  const before = load(true);
  before.armFault('erase', 2);
  before.takeFault('erase');
  await before.faultsSaved();
  const after = load(true);
  expect(after.armedFault('erase')).toBe(0);
  await after.loadFaults();
  expect(after.armedFault('erase')).toBe(1);
  expect(after.takeFault('erase')).toBe(true);
  await after.faultsSaved();
  const third = load(true);
  await third.loadFaults();
  expect(third.armedFault('erase')).toBe(0);
});

test('release build: arming does nothing and nothing fails', () => {
  const f = load(false);
  expect(f.faultSwitchAvailable).toBe(false);
  f.armFault('erase', 2);
  expect(f.armedFault('erase')).toBe(0);
  expect(f.takeFault('erase')).toBe(false);
});

test('release build: a stored count is never loaded', async () => {
  const dev = load(true);
  dev.armFault('erase', 2);
  await dev.faultsSaved();
  const release = load(false);
  await release.loadFaults();
  expect(release.armedFault('erase')).toBe(0);
  expect(release.takeFault('erase')).toBe(false);
});
