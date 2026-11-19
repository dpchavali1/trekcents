import { describe, expect, it } from 'vitest';
import { openDockBrowser, dockBrowserCallback, validateDockAuthorization, DOCK_OPEN_PATH } from '../src/admin/admindock';
import type { AdminEnv } from '../src/admin/env';
const origin = 'https://admin.monisplit.com', state = 'a'.repeat(32), now = 1_800_000_000_000;
const config = { ADMINDOCK_ENABLED: 'true', ADMIN_ORIGIN: origin, ADMIN_GOOGLE_CLIENT_ID: 'test-client', ADMIN_SESSION_SECRET: 'test-only-admindock-secret' } as AdminEnv;
const auth = () => new URL('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: 'test-client', redirect_uri: origin + '/admin-api/v1/auth/callback', response_type: 'code', scope: 'openid email', state, nonce: 'nonce', code_challenge: 'b'.repeat(43), code_challenge_method: 'S256' }));
describe('AdminDock callback handoff', () => {
  it('keeps the existing browser login unchanged without a marker', async () => {
    expect(await dockBrowserCallback(new Request(origin + '/admin-api/v1/auth/callback?code=one&state=' + state), config, now)).toBeNull();
  });
  it('forwards only code and state and clears the short-lived HttpOnly marker', async () => {
    const opened = await openDockBrowser(new Request(origin + DOCK_OPEN_PATH + '?authorization=' + encodeURIComponent(auth().toString())), config, now);
    expect(opened.status).toBe(303); const cookie = opened.headers.get('set-cookie')!;
    expect(cookie).toContain('HttpOnly'); expect(cookie).toContain('Secure');
    const result = (await dockBrowserCallback(new Request(origin + '/admin-api/v1/auth/callback?code=single-use&state=' + state, { headers: { Cookie: cookie.split(';')[0] } }), config, now))!;
    const uri = new URL(result.headers.get('location')!);
    expect(uri.protocol).toBe('admindock:'); expect(uri.pathname).toBe('/monisplit'); expect([...uri.searchParams.keys()].sort()).toEqual(['code','state']);
    expect(result.headers.get('set-cookie')).toContain('Max-Age=0');
  });
  it('rejects wrong states, tampering and expiration', async () => {
    const opened = await openDockBrowser(new Request(origin + DOCK_OPEN_PATH + '?authorization=' + encodeURIComponent(auth().toString())), config, now);
    const cookie = opened.headers.get('set-cookie')!.split(';')[0];
    for (const [s, c, at] of [['c'.repeat(32),cookie,now], [state,cookie+'bad',now], [state,cookie,now+600001]] as const) {
      expect(await dockBrowserCallback(new Request(origin + '/admin-api/v1/auth/callback?code=one&state='+s, { headers: { Cookie:c } }), config, at)).toBeNull();
    }
  });
  it('requires an explicitly enabled feature', async () => {
    expect((await openDockBrowser(new Request(origin + DOCK_OPEN_PATH), {...config, ADMINDOCK_ENABLED:undefined}, now)).status).toBe(404);
  });
  it('rejects foreign endpoints, scopes, redirects and clients', () => {
    for (const [k,v] of [['client_id','evil'], ['redirect_uri','https://evil.example'], ['scope','openid email admin'], ['code_challenge_method','plain']]) {
      const u=auth(); u.searchParams.set(k,v); expect(()=>validateDockAuthorization(u.toString(),config)).toThrow();
    }
  });
});
