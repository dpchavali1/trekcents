// Review finding 16: a language's strings arrive before it applies, so nothing renders as `[hi: key]`.
import { describe, expect, it, vi } from 'vitest';

describe('lazy language loading', () => {
  it('switches only once the strings are in', async () => {
    vi.resetModules(); // fresh i18n state: no language loaded yet (test/setup.ts preloaded another module instance)
    const i18n = await import('../src/i18n');
    const core = await import('@shared/i18n/core');
    i18n.setLanguage('en');
    const switching = i18n.setLanguage('hi');
    expect(core.currentLanguage()).toBe('en'); // still English while the chunk loads
    expect(i18n.t('Language')).toBe('Language');
    await switching;
    expect(core.currentLanguage()).toBe('hi');
    expect(i18n.t('Language')).toBe('भाषा'); // web table
    expect(core.tr('Cancel')).toBe('रद्द करें'); // shared table
    expect(document.documentElement.lang).toBe('hi');
    expect(localStorage.getItem('trekcents.lang')).toBe('hi');
    // Already loaded: synchronous, so tests and the picker don't flicker.
    void i18n.setLanguage('en');
    void i18n.setLanguage('hi');
    expect(core.currentLanguage()).toBe('hi');
  });
});
