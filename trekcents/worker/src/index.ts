import { refresh, register } from './auth';
import { createCategory, setCategoryOverride, updateCategory } from './categories';
import { cleanupReceipts, getReceiptUrl, issueReceiptUpload, readReceipt, uploadReceipt } from './receipts';
import { getChanges, myGroups } from './feed';
import { registerPushToken, unregisterPushToken } from './push';
import type { Env } from './env';
import { commandError, errorResponse } from './errors';
import { createExpense, deleteExpense, restoreExpense, updateExpense } from './expenses';
import { getHistory } from './history';
import { log } from './log';
import { addParticipant, createGroup, linkSelf, revokeAccess, updateParticipant } from './groups';
import { joinPage } from './joinPage';
import { resolvePrincipal } from './webauth/principal';
import { webAuthRoute } from './webauth/routes';
import { createWebLinkCode } from './webauth/link';
import { withApiHeaders } from './webauth/headers';
import { createInvite, previewInvite, redeemInvite, redeemLegacyCode, revokeInvite } from './invites';

// Mutations will be `POST /v1/call/:name` (same names and bodies as the Firebase callables), added in C2+.
export type Handler = (env: Env, uid: string, data: unknown, now: number, ip: string, origin: string, defer?: (p: Promise<unknown>) => void) => Promise<unknown>;
export const CALLS: Record<string, Handler> = {
  v2CreateGroup: createGroup, v2AddParticipant: addParticipant, v2UpdateParticipant: updateParticipant, v2RevokeAccess: revokeAccess, v2LinkSelf: linkSelf,
  v2CreateExpense: createExpense, v2UpdateExpense: updateExpense, v2DeleteExpense: deleteExpense, v2RestoreExpense: restoreExpense, v2GetHistory: getHistory,
  v2IssueReceiptUpload: issueReceiptUpload, v2GetReceiptUrl: getReceiptUrl,
  v2CreateCategory: createCategory, v2UpdateCategory: updateCategory, v2SetCategoryOverride: setCategoryOverride,
  v2CreateWebLinkCode: createWebLinkCode,
  v2RegisterPushToken: registerPushToken, v2UnregisterPushToken: unregisterPushToken,
  v2CreateInvite: createInvite, v2RevokeInvite: revokeInvite, v2PreviewInvite: previewInvite, v2RedeemInvite: redeemInvite, v2RedeemLegacyCode: redeemLegacyCode,
};

const MAX_BODY_BYTES = 256 * 1024;
async function readJson(request: Request): Promise<unknown> {
  if (Number(request.headers.get('Content-Length') ?? 0) > MAX_BODY_BYTES) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Request is too large.');
  let text: string;
  try { text = await request.text(); } catch { throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Body must be JSON.'); }
  if (text.length > MAX_BODY_BYTES) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Request is too large.');
  try { return JSON.parse(text); } catch { throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Body must be JSON.'); }
}

export default {
  // `/api/v1/*` is the same-origin mount for the web app: cookie sessions, CSRF and no-store headers. Bare `/v1/*` stays bearer-only for native.
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      url.pathname = url.pathname.slice(4) || '/';
      return withApiHeaders(await route(request, env, ctx, url, true));
    }
    return route(request, env, ctx, url, false);
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(cleanupReceipts(env, Date.now()).then((r) => log('receipt-cleanup', { ...r }, 'log')));
  },
} satisfies ExportedHandler<Env>;

async function route(request: Request, env: Env, ctx: ExecutionContext, url: URL, viaApi: boolean): Promise<Response> {
  {
    const now = Date.now();
    const publicOrigin = viaApi ? `${url.origin}/api` : url.origin;
    const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
    try {
      if (viaApi) {
        const web = await webAuthRoute(env, request, url, ip, now, () => readJson(request));
        if (web) return web;
      }
      if (request.method === 'POST' && url.pathname === '/v1/auth/register') return Response.json({ data: await register(env, ip, now) });
      if (request.method === 'POST' && url.pathname === '/v1/auth/refresh') return Response.json({ data: await refresh(env, await readJson(request), ip, now) });
      const call = /^\/v1\/call\/([A-Za-z0-9]{1,64})$/.exec(url.pathname);
      if (request.method === 'POST' && call) {
        const { uid } = await resolvePrincipal(env, request, now, viaApi);
        const handler = Object.hasOwn(CALLS, call[1]) ? CALLS[call[1]] : undefined;
        if (!handler) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown command.');
        return Response.json({ data: await handler(env, uid, await readJson(request), now, ip, publicOrigin, (p) => ctx.waitUntil(p)) });
      }
      const up = /^\/v1\/receipts\/upload\/([A-Za-z0-9_.-]{1,2048})$/.exec(url.pathname);
      if (request.method === 'PUT' && up) return Response.json({ data: await uploadReceipt(env, request, up[1], now) });
      const rd = /^\/v1\/receipts\/read\/([A-Za-z0-9_.-]{1,2048})$/.exec(url.pathname);
      if (request.method === 'GET' && rd) return await readReceipt(env, rd[1], now);
      const feed = /^\/v1\/groups\/([A-Za-z0-9_-]{1,64})\/changes$/.exec(url.pathname);
      if (request.method === 'GET' && feed) {
        const { uid } = await resolvePrincipal(env, request, now, viaApi);
        return Response.json({ data: await getChanges(env.DB, uid, feed[1], url.searchParams.get('since'), url.searchParams.get('limit')) });
      }
      const joinLink = /^\/join\/([^/]{1,64})$/.exec(url.pathname);
      if (request.method === 'GET' && joinLink) {
        if (url.searchParams.get('web') === '1' && env.ASSETS) return env.ASSETS.fetch(request);
        return joinPage(joinLink[1], url.host, env.APP_ORIGIN);
      }
      if (request.method === 'GET' && url.pathname === '/v1/me/groups') return Response.json({ data: await myGroups(env.DB, (await resolvePrincipal(env, request, now, viaApi)).uid) });
      if (request.method === 'GET' && url.pathname === '/v1/me') return Response.json({ data: { uid: (await resolvePrincipal(env, request, now, viaApi)).uid } });
      return Response.json({ error: { status: 'not-found', message: 'Not found.', details: {} } }, { status: 404 });
    } catch (e) {
      return errorResponse(e);
    }
  }
}
