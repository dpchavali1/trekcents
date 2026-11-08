// Hardening step 5: the storage fault switch counts down in debug builds and can never arm in a release build.
type FaultSwitch = typeof import('../../src/data/faultSwitch');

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

test('release build: arming does nothing and nothing fails', () => {
  const f = load(false);
  expect(f.faultSwitchAvailable).toBe(false);
  f.armFault('erase', 2);
  expect(f.armedFault('erase')).toBe(0);
  expect(f.takeFault('erase')).toBe(false);
});
