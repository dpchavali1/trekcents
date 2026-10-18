import { commandError } from '../errors';
import { writeAudit } from './audit';
import { clearCookie } from '../webauth/cookies';
import { ADMIN_SESSION_COOKIE, csrfToken, endSession, type AdminRole, type AdminSession } from './auth';
import { adminEnvName, type AdminEnv } from './env';

export interface RouteCtx { env: AdminEnv; request: Request; url: URL; now: number; requestId: string; session: AdminSession }

export interface Route {
  method: 'GET' | 'POST';
  path: string;
  /** Lowest role that may call it. Every route here needs a session; the unauthenticated login routes live in index.ts. */
  minRole: AdminRole;
  /** Changes state: needs Origin + CSRF, and must leave an admin_audit row (asserted for the whole table in admin.test.ts). */
  mutating: boolean;
  handler(ctx: RouteCtx): Promise<Response>;
}

// Phase 3c is read-only apart from logging out. No SQL passthrough and no generic dispatcher: add a route here or it does not exist.
export const ROUTES: Route[] = [
  {
    method: 'GET', path: '/admin-api/v1/session', minRole: 'SUPPORT_READONLY', mutating: false,
    async handler({ env, session }) {
      return Response.json({ admin: { id: session.adminId, email: session.email, role: session.role }, environment: adminEnvName(env), csrf: await csrfToken(env, session.sessionHash), expiresAt: session.expiresAt });
    },
  },
  {
    method: 'POST', path: '/admin-api/v1/auth/logout', minRole: 'SUPPORT_READONLY', mutating: true,
    async handler({ env, session, now, requestId }) {
      await endSession(env, session);
      await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'auth.logout', requestId }, now);
      return new Response(null, { status: 204, headers: { 'Set-Cookie': clearCookie(ADMIN_SESSION_COOKIE) } });
    },
  },
  {
    method: 'GET', path: '/admin-api/v1/admins', minRole: 'SECURITY_ADMIN', mutating: false,
    async handler({ env }) {
      const { results } = await env.DB.prepare('SELECT admin_id, email, role, disabled_at, google_sub IS NOT NULL AS bound FROM admin_users ORDER BY created_at').all<{ admin_id: string; email: string; role: string; disabled_at: number | null; bound: number }>();
      return Response.json({ admins: results.map((r) => ({ id: r.admin_id, email: r.email, role: r.role, disabled: r.disabled_at !== null, bound: !!r.bound })) });
    },
  },
];

export const findRoute = (method: string, path: string) => ROUTES.find((r) => r.method === method && r.path === path);
export const forbidden = () => commandError('permission-denied', 'ROLE_FORBIDDEN', 'Your role cannot do this.');
