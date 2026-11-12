// Guest report language (design review DR-5): the page follows Accept-Language (en, hi, te), every string it shows has
// Hindi and Telugu, and the ones the app already has stay word for word the same as the app's.
import { describe, expect, it } from 'vitest';
import appResources from '../../src/i18n/resources.json';
import { BUILT_IN_CATEGORIES } from '../../src/domain/categories';
import source from '../src/guestReport.ts?raw';
import { GUEST_STRINGS, guestLanguage, guestTr } from '../src/guestStrings';

describe('guestLanguage', () => {
  it.each([
    [null, 'en'], ['', 'en'], ['*', 'en'], ['fr-FR,fr;q=0.9', 'en'],
    ['hi', 'hi'], ['hi-IN,hi;q=0.9,en-US;q=0.8,en;q=0.7', 'hi'], ['te-IN', 'te'], ['TE', 'te'],
    ['en-IN,en;q=0.9,hi;q=0.8', 'en'], // English first wins
    ['fr;q=1, te;q=0.5, hi;q=0.4', 'te'], // the best supported one
    ['en;q=0.3, hi;q=0.7', 'hi'], // q-values, not order
    ['hi;q=0', 'en'], // q=0 means "not this one"
    ['hi;q=abc', 'en'],
  ] as const)('%s → %s', (header, lang) => {
    expect(guestLanguage(header)).toBe(lang);
  });
});

describe('guest report strings', () => {
  const app = appResources as Record<string, { hi?: string; te?: string }>;
  const used = new Set<string>([
    ...[...source.matchAll(/\bt\((['"])(.+?)\1/g)].map((m) => m[2]!),
    ...[...source.matchAll(/plural\([^,]+, '([^']+)', '([^']+)'\)/g)].flatMap((m) => [m[1]!, m[2]!]),
    ...BUILT_IN_CATEGORIES.map((c) => c.label),
  ]);

  it('finds the strings the page uses', () => {
    expect(used.size).toBeGreaterThan(40);
    expect(used).toContain('Owes {0}');
    expect(used).toContain('{0} person');
  });

  it('has Hindi and Telugu for every one', () => {
    for (const key of used) {
      expect(GUEST_STRINGS[key]?.hi, key).toBeTruthy();
      expect(GUEST_STRINGS[key]?.te, key).toBeTruthy();
    }
  });

  it('keeps every string the app also has identical to the app', () => {
    for (const [key, v] of Object.entries(GUEST_STRINGS)) {
      if (app[key]) expect(v, key).toEqual({ hi: app[key].hi, te: app[key].te });
    }
  });

  it('fills placeholders and never says "Pay" for a balance', () => {
    expect(guestTr('en')('Owes {0}', ['₹5.00'])).toBe('Owes ₹5.00');
    expect(guestTr('hi')('Owes {0}', ['₹5.00'])).toBe('₹5.00 देने हैं');
    expect(guestTr('te')('{0} pays {1}', ['A', 'B'])).toBe('A, Bకు చెల్లించాలి');
    expect(guestTr('hi')('Not in the table')).toBe('Not in the table'); // English rather than a blank
    expect(used).not.toContain('Pay {0}');
    expect(used).not.toContain('Get {0}');
  });
});
