jest.mock('../../src/data/cloud', () => ({ apiBaseUrl: () => 'https://monisplit.com' }));
import { getHumanCheckToken, humanCheckUrl, tokenFromRedirect } from '../../src/data/humanCheck';

describe('human check token from the /verify redirect', () => {
  it('reads the token and ignores anything that is not the redirect', () => {
    expect(tokenFromRedirect('monisplit://turnstile?token=abc.DEF-1')).toBe('abc.DEF-1');
    expect(tokenFromRedirect('monisplit://turnstile?token=a%2Bb')).toBe('a+b');
    expect(tokenFromRedirect('monisplit://turnstile')).toBeNull();
    expect(tokenFromRedirect('monisplit://turnstile?token=')).toBeNull();
    expect(tokenFromRedirect('monisplit://other?token=abc')).toBeNull();
    expect(tokenFromRedirect(`monisplit://turnstile?token=${'x'.repeat(3000)}`)).toBeNull();
  });

  it('opens the page and returns the token on success; null when cancelled, dismissed or the browser fails', async () => {
    const open = jest.fn(async () => ({ type: 'success' as const, url: 'monisplit://turnstile?token=tok1' }));
    expect(await getHumanCheckToken(open as never)).toBe('tok1');
    expect(open).toHaveBeenCalledWith('https://monisplit.com/verify', 'monisplit://turnstile');
    expect(await getHumanCheckToken((async () => ({ type: 'cancel' })) as never)).toBeNull();
    expect(await getHumanCheckToken((async () => { throw new Error('no browser'); }) as never)).toBeNull();
  });
});

test('the check page follows the build\'s site, and falls back to production for anything else', () => {
  expect(humanCheckUrl('https://staging.monisplit.com')).toBe('https://staging.monisplit.com/verify');
  expect(humanCheckUrl('https://monisplit.com')).toBe('https://monisplit.com/verify');
  expect(humanCheckUrl('http://192.168.1.5:8787')).toBe('https://monisplit.com/verify');
  expect(humanCheckUrl(null)).toBe('https://monisplit.com/verify');
});
