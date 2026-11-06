import { SELF, env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { noindexOnStaging } from '../src/noindex';

describe('noindex on staging', () => {
  it('tags every response on staging, including immutable ones, and leaves other environments alone', async () => {
    const immutable = Response.redirect('https://staging.monisplit.com/', 302); // headers are immutable, like ASSETS.fetch
    const tagged = noindexOnStaging({ ...env, ENVIRONMENT: 'staging' }, immutable);
    expect(tagged.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(tagged.status).toBe(302);
    expect(tagged.headers.get('location')).toBe('https://staging.monisplit.com/');
    for (const name of ['production', 'test', undefined]) {
      expect(noindexOnStaging({ ...env, ENVIRONMENT: name }, new Response('x')).headers.get('x-robots-tag')).toBeNull();
    }
  });

  it('does not tag the test worker', async () => {
    const r = await SELF.fetch('https://api.test/v1/config');
    expect(r.headers.get('x-robots-tag')).toBeNull();
  });
});
