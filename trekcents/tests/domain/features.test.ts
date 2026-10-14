import { FEATURE_DEFAULTS, isEnabled, parseFeatureOverrides } from '../../src/config/features';

describe('feature flags', () => {
  test('only the already-shipped smart parser is on by default', () => {
    const on = Object.entries(FEATURE_DEFAULTS).filter(([, v]) => v).map(([k]) => k);
    expect(on).toEqual(['smartParserV2']);
    expect(isEnabled('recurringExpenses')).toBe(false);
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
