import { DOCK_OPEN_PATH, openDockBrowser, dockBrowserCallback } from './admindock';
import { randomToken, timingSafeEqual } from '../crypto';
import { commandError, errorResponse } from '../errors';
import { rateLimit } from '../ratelimit';
import type { Fetch } from '../webauth/googleOidc';
import { requireAccess } from './access';
import { accessLogin, CALLBACK_PATH, csrfToken, finishLogin, loadSession, roleAtLeast, START_PATH, startLogin, startReauth } from './auth';
import type { AdminEnv } from './env';
import { collectDailyMetrics, recordJob } from './metrics';
import { auditCheckpoint } from './ops';
import { purgeExpired } from './retention';
import { findRoute, forbidden } from './routes';

export interface AdminDeps { fetch: Fetch; now: () => number }

const ACCESS_LOGIN_PATH = '/admin-api/v1/auth/access';
const REAUTH_PATH = '/admin-api/v1/auth/reauth';

// Applied to every response, API and assets alike (the assets also get the same set from admin/public/_headers).
function secure(res: Response): Response {
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'private, no-store');
  out.headers.set('X-Content-Type-Options', 'nosniff');
  out.headers.set('X-Robots-Tag', 'noindex, nofollow');
  out.headers.set('Referrer-Policy', 'no-referrer');
  out.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  out.headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  out.headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  out.headers.set('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'self' https://accounts.google.com; frame-ancestors 'none'");
  return out;
}

export function createAdminHandler(deps: AdminDeps) {
  return async function handle(request: Request, env: AdminEnv): Promise<Response> {
    const now = deps.now(), requestId = randomToken(9);
    try {
      // 1. Cloudflare Access, for everything on this host including the static shell. Unconfigured fails closed.
      const accessId = await requireAccess(request, env, deps.fetch, now);
      const url = new URL(request.url);
      if (!url.pathname.startsWith('/admin-api/')) {
        if (request.method !== 'GET' && request.method !== 'HEAD') throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Not found.');
        return secure(env.ASSETS ? await env.ASSETS.fetch(request) : new Response('Not found', { status: 404 }));
      }

      if (request.method === 'GET' && url.pathname === DOCK_OPEN_PATH) {
        await rateLimit(env.DB, `admin-auth:${request.headers.get('CF-Connecting-IP') ?? 'unknown'}`, 20, 10 * 60_000, now);
        return secure(await openDockBrowser(request, env, now));
      }

      // 2. Login handshake: no session yet, rate limited per IP.
      if (request.method === 'GET' && (url.pathname === START_PATH || url.pathname === CALLBACK_PATH || url.pathname === REAUTH_PATH || url.pathname === ACCESS_LOGIN_PATH)) {
        await rateLimit(env.DB, `admin-auth:${request.headers.get('CF-Connecting-IP') ?? 'unknown'}`, 20, 10 * 60_000, now);
        if (url.pathname === CALLBACK_PATH) {
          const handoff = await dockBrowserCallback(request, env, now);
          if (handoff) return secure(handoff);
        }
        if (url.pathname === ACCESS_LOGIN_PATH) return secure(await accessLogin(env, accessId.email, now, requestId));
        return secure(url.pathname === START_PATH ? await startLogin(env, now) : url.pathname === REAUTH_PATH ? await startReauth(request, env, now) : await finishLogin(request, env, deps.fetch, now, requestId));
      }

      // 3. Everything else is the fixed route table.
      const route = findRoute(request.method, url.pathname);
      if (!route) throw commandError('not-found', 'INVALID_ARGUMENT', 'Not found.');
      const session = await loadSession(request, env, now);
      if (!session) throw commandError('unauthenticated', 'AUTH_REQUIRED', 'Sign in required.');
      if (!roleAtLeast(session.role, route.minRole)) throw forbidden();
      if (route.matchAccessIdentity && accessId.email !== session.email.toLowerCase()) throw forbidden();
      if (route.mutating) {
        if (request.headers.get('Origin') !== env.ADMIN_ORIGIN) throw commandError('permission-denied', 'ACCESS_DENIED', 'Not available.');
        const sent = request.headers.get('X-CSRF-Token') ?? '';
        if (!timingSafeEqual(sent, await csrfToken(env, session.sessionHash))) throw commandError('permission-denied', 'ACCESS_DENIED', 'Not available.');
      }
      return secure(await route.handler({ env, request, url, now, requestId, session, fetch: deps.fetch }));
    } catch (e) {
      return secure(errorResponse(e));
    }
  };
}

export default {
  fetch: createAdminHandler({ fetch: (i, init) => fetch(i, init), now: () => Date.now() }),
  scheduled: async (_event, env) => {
    const jobs = [
      ['admin.purge', () => purgeExpired(env, Date.now())],
      ['admin.metrics', () => collectDailyMetrics(env, Date.now())],
      ['admin.audit-checkpoint', () => auditCheckpoint(env)],
    ] as const;
    let failed = false;
    for (const [name, run] of jobs) {
      try {
        await recordJob<object>(env, name, run);
      } catch {
        failed = true; // recordJob stores the outcome. Independent jobs should still run.
      }
    }
    await env.DB.prepare('DELETE FROM job_runs WHERE started_at < ?').bind(Date.now() - 90 * 86_400_000).run();
    if (failed) throw new Error('An admin scheduled job failed');
  },
} satisfies ExportedHandler<AdminEnv>;
