// Identity phase 1 item 13: the seed script runs only against allowlisted nonproduction deployments.
import { allowedTarget, STAGING, TargetError, verifyTarget } from '../scripts/seedTarget';

const answering = (environment: unknown, init: ResponseInit = {}) => {
  const calls: [string, RequestInit | undefined][] = [];
  const impl = (async (url: string, opts?: RequestInit) => {
    calls.push([url, opts]);
    return new Response(JSON.stringify({ data: { featuresOff: ['x'], environment } }), { status: 200, ...init });
  }) as unknown as typeof fetch;
  return { impl, calls };
};

describe('13. seed tooling fails closed outside allowlisted nonproduction deployments', () => {
  it.each([
    'https://monisplit.com', 'https://www.monisplit.com', 'https://trekcents-api.trekcents-contact.workers.dev',
    'https://trekcents-api-staging.trekcents-contact.workers.dev', 'http://staging.monisplit.com', 'https://staging.monisplit.com.evil.test',
    'https://evil.test', 'not a url',
  ])('refuses %s before any network call', async (api) => {
    const { impl, calls } = answering('staging');
    expect(() => allowedTarget(api)).toThrow(TargetError);
    await expect(verifyTarget(api, impl)).rejects.toThrow(TargetError);
    expect(calls).toHaveLength(0);
  });

  it('refuses URLs that smuggle credentials, paths or queries', () => {
    for (const api of [`https://u:p@staging.monisplit.com`, `${STAGING}/v1`, `${STAGING}?x=1`]) expect(() => allowedTarget(api)).toThrow(TargetError);
  });

  it('refuses staging whose Worker reports production (or nothing), and asks without following redirects', async () => {
    for (const env of ['production', undefined, 'development']) {
      const { impl, calls } = answering(env);
      await expect(verifyTarget(STAGING, impl)).rejects.toThrow(/Refusing to seed/);
      expect(calls[0]).toEqual([`${STAGING}/v1/config`, { redirect: 'error' }]);
    }
  });

  it('refuses when the config request is redirected or fails', async () => {
    const redirected = (async () => { throw new TypeError('unexpected redirect'); }) as unknown as typeof fetch;
    await expect(verifyTarget(STAGING, redirected)).rejects.toThrow(TargetError);
    await expect(verifyTarget(STAGING, answering('staging', { status: 302 }).impl)).rejects.toThrow(TargetError);
  });

  it('accepts staging reporting staging, and a local Worker reporting development or test', async () => {
    await expect(verifyTarget(`${STAGING}/`, answering('staging').impl)).resolves.toEqual({ origin: STAGING, environment: 'staging', featuresOff: ['x'] });
    await expect(verifyTarget('http://localhost:8787', answering('development').impl)).resolves.toMatchObject({ environment: 'development' });
    await expect(verifyTarget('https://127.0.0.1:8787', answering('test').impl)).resolves.toMatchObject({ environment: 'test' });
    await expect(verifyTarget('http://localhost:8787', answering('staging').impl)).rejects.toThrow(TargetError);
  });
});
