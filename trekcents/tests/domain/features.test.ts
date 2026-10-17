import { FEATURE_DEFAULTS, isEnabled, parseFeatureOverrides } from '../../src/config/features';

describe('feature flags', () => {
  test('safe local/read-only high-value features are on; schema-changing writers stay off', () => {
    const on = Object.entries(FEATURE_DEFAULTS).filter(([, v]) => v).map(([k]) => k);
    expect(on).toEqual(['smartParserV2', 'multiTransactionScreenshot', 'expenseSearch', 'merchantMemory', 'groupInsights']);
    expect(isEnabled('advancedSplits')).toBe(false);
    expect(isEnabled('multiplePayers')).toBe(false);
    expect(isEnabled('receiptItemization')).toBe(false);
    expect(isEnabled('recurringExpenses')).toBe(false);
    expect(isEnabled('splitwiseImport')).toBe(false);
  });
  test('overrides turn flags on and off and ignore unknown names', () => {
    expect(parseFeatureOverrides(' recurringExpenses, -smartParserV2 ,bogus,-,')).toEqual({
      recurringExpenses: true,
      smartParserV2: false,
    });
    expect(parseFeatureOverrides(undefined)).toEqual({});
    expect(parseFeatureOverrides('toString,__proto__')).toEqual({});
  });
  test('a build override wins over the default', () => {
    jest.isolateModules(() => {
      process.env.EXPO_PUBLIC_FEATURES = 'expenseSearch,-smartParserV2';
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- fresh module per env
      const f = require('../../src/config/features') as typeof import('../../src/config/features');
      expect(f.isEnabled('expenseSearch')).toBe(true);
      expect(f.isEnabled('smartParserV2')).toBe(false);
      delete process.env.EXPO_PUBLIC_FEATURES;
    });
  });
});

describe('remote switch-offs reach screens already showing', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- the real module, not a test's mock
  const f = require('../../src/config/features') as typeof import('../../src/config/features');
  afterEach(() => f.setRemoteOff([]));

  test('subscribers hear a changed list once, and not a repeat of the same list', () => {
    const heard: number[] = [];
    const stop = f.subscribeFeatures(() => heard.push(f.featuresVersion()));
    f.setRemoteOff(['recurringExpenses']);
    f.setRemoteOff(['recurringExpenses']);
    f.setRemoteOff([]);
    stop();
    f.setRemoteOff(['groupInsights']);
    expect(heard).toHaveLength(2);
    expect(heard[1]).toBeGreaterThan(heard[0]);
  });
});
