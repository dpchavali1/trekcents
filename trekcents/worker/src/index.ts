import { authenticate, refresh, register } from './auth';
import { createCategory, setCategoryOverride, updateCategory } from './categories';
import { getChanges, myGroups } from './feed';
import type { Env } from './env';
import { commandError, errorResponse } from './errors';
import { createExpense, deleteExpense, updateExpense } from './expenses';
import { addParticipant, createGroup, revokeAccess, updateParticipant } from './groups';
import { createInvite, redeemInvite, redeemLegacyCode, revokeInvite } from './invites';

// Mutations will be `POST /v1/call/:name` (same names and bodies as the Firebase callables), added in C2+.
export type Handler = (env: Env, uid: string, data: unknown, now: number, ip: string) => Promise<unknown>;
export const CALLS: Record<string, Handler> = {
  v2CreateGroup: createGroup, v2AddParticipant: addParticipant, v2UpdateParticipant: updateParticipant, v2RevokeAccess: revokeAccess,
  v2CreateExpense: createExpense, v2UpdateExpense: updateExpense, v2DeleteExpense: deleteExpense,
  v2CreateCategory: createCategory, v2UpdateCategory: updateCategory, v2SetCategoryOverride: setCategoryOverride,
  v2CreateInvite: createInvite, v2RevokeInvite: revokeInvite, v2RedeemInvite: redeemInvite, v2RedeemLegacyCode: redeemLegacyCode,
};

async function readJson(request: Request): Promise<unknown> {
  try { return await request.json(); } catch { throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Body must be JSON.'); }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const now = Date.now();
    const url = new URL(request.url);
    const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
    try {
      if (request.method === 'POST' && url.pathname === '/v1/auth/register') return Response.json({ data: await register(env, ip, now) });
      if (request.method === 'POST' && url.pathname === '/v1/auth/refresh') return Response.json({ data: await refresh(env, await readJson(request), ip, now) });
      const call = /^\/v1\/call\/([A-Za-z0-9]{1,64})$/.exec(url.pathname);
      if (request.method === 'POST' && call) {
        const uid = await authenticate(env, request, now);
        const handler = Object.hasOwn(CALLS, call[1]) ? CALLS[call[1]] : undefined;
        if (!handler) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown command.');
        return Response.json({ data: await handler(env, uid, await readJson(request), now, ip) });
      }
      const feed = /^\/v1\/groups\/([A-Za-z0-9_-]{1,64})\/changes$/.exec(url.pathname);
      if (request.method === 'GET' && feed) {
        const uid = await authenticate(env, request, now);
        return Response.json({ data: await getChanges(env.DB, uid, feed[1], url.searchParams.get('since'), url.searchParams.get('limit')) });
      }
      if (request.method === 'GET' && url.pathname === '/v1/me/groups') return Response.json({ data: await myGroups(env.DB, await authenticate(env, request, now)) });
      if (request.method === 'GET' && url.pathname === '/v1/me') return Response.json({ data: { uid: await authenticate(env, request, now) } });
      return Response.json({ error: { status: 'not-found', message: 'Not found.', details: {} } }, { status: 404 });
    } catch (e) {
      return errorResponse(e);
    }
  },
} satisfies ExportedHandler<Env>;
