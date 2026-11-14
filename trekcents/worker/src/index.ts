import { deleteGroup, executeDueGroupDeletions } from './groupDeletion';
import { readJson } from './body';
import { refresh, register } from './auth';
import { nativeAuthRoute } from './nativeAuthRoutes';
import { createCategory, setCategoryOverride, updateCategory } from './categories';
import { createRecurring, updateRecurring } from './recurring';
import { createSettlementRequest, dismissSettlementRequest, listSettlementRequests } from './settlementRequests';
import { cleanupExpiredAuth } from './cleanup';
import { cleanupReceipts, getReceiptUrl, issueReceiptUpload, readReceipt, uploadReceipt } from './receipts';
import { getChanges, myGroups } from './feed';
import { openPushRef, registerPushToken, releasePushToken, unregisterPushToken } from './push';
import type { Env } from './env';
import { withSentry } from '@sentry/cloudflare';
import { AppError, commandError, errorResponse } from './errors';
import { sentryOptions } from './sentry';
import { errorName, log } from './log';
import { createExpense, deleteExpense, restoreExpense, updateExpense } from './expenses';
import { getHistory } from './history';
import { addParticipant, createGroup, linkSelf, listMembers, resolveClaim, setClaimApproval, setLink, updateParticipant } from './groups';
import { joinPage } from './joinPage';
import { createGuestLink, guestPage, listGuestLinks, revokeGuestLink } from './guestLinks';
import {
  cancelRequest, claimOwnership, deleteAccount, leaveGroup, listRequests, previewMembership, proposeResolution, requestExpenseChange, requestParticipantChange,
  confirmPaymentAsOwner, renameGroup, respondToRequest, setGroupDescription, revokeAccess, setApprovalRequired, sweepRequests, transferOwnership,
} from './membership';
import { resolvePrincipal } from './webauth/principal';
import { webAuthRoute } from './webauth/routes';
import { createWebLinkCode } from './webauth/link';
import { recoverAccount } from './webauth/recovery';
import { getSignInMethods, startEmailEnroll, verifyEmailEnroll } from './webauth/enroll';
import { withApiHeaders } from './webauth/headers';
import { configResponse } from './config';
import { noindexOnStaging } from './noindex';
import { overEdgeLimit } from './edgeLimit';
import { getProfile, setProfile } from './profile';
import { getNotificationPrefs, setNotificationPrefs } from './notificationPrefs';
import { createInvite, inviteGroupName, listInvites, previewInvite, redeemInvite, redeemLegacyCode, revokeInvite } from './invites';
import { INVITE_TOKEN } from '../../src/domain/groupCommands';

// Mutations will be `POST /v1/call/:name` (same names and bodies as the Firebase callables), added in C2+.
export type Handler = (env: Env, uid: string, data: unknown, now: number, ip: string, origin: string, defer?: (p: Promise<unknown>) => void) => Promise<unknown>;
export const CALLS: Record<string, Handler> = {
  v2CreateGroup: createGroup, v2AddParticipant: addParticipant, v2UpdateParticipant: updateParticipant, v2RevokeAccess: revokeAccess, v2LinkSelf: linkSelf,
  v2GetProfile: getProfile, v2SetProfile: setProfile, v2GetNotificationPrefs: getNotificationPrefs, v2SetNotificationPrefs: setNotificationPrefs,
  v2SetLink: setLink, v2ResolveClaim: resolveClaim, v2ListMembers: listMembers, v2SetClaimApproval: setClaimApproval,
  v2CreateExpense: createExpense, v2UpdateExpense: updateExpense, v2DeleteExpense: deleteExpense, v2RestoreExpense: restoreExpense, v2GetHistory: getHistory,
  v2IssueReceiptUpload: issueReceiptUpload, v2GetReceiptUrl: getReceiptUrl,
  v2CreateCategory: createCategory, v2UpdateCategory: updateCategory, v2SetCategoryOverride: setCategoryOverride,
  v2CreateRecurring: createRecurring, v2UpdateRecurring: updateRecurring,
  v2CreateSettlementRequest: createSettlementRequest, v2DismissSettlementRequest: dismissSettlementRequest, v2ListSettlementRequests: listSettlementRequests,
  v2CreateWebLinkCode: createWebLinkCode, v2RecoverAccount: recoverAccount, v2StartEmailEnroll: startEmailEnroll, v2VerifyEmailEnroll: verifyEmailEnroll, v2GetSignInMethods: getSignInMethods,
  v2RegisterPushToken: registerPushToken, v2UnregisterPushToken: unregisterPushToken, v2OpenPushRef: openPushRef,
  v2PreviewMembership: previewMembership, v2LeaveGroup: leaveGroup, v2DeleteGroup: deleteGroup, v2RemoveMember: revokeAccess, v2ProposeResolution: proposeResolution,
  v2RespondToRequest: respondToRequest, v2ConfirmPaymentAsOwner: confirmPaymentAsOwner, v2CancelRequest: cancelRequest, v2ListRequests: listRequests, v2TransferOwnership: transferOwnership,
  v2ClaimOwnership: claimOwnership, v2SetApprovalRequired: setApprovalRequired, v2RenameGroup: renameGroup, v2SetGroupDescription: setGroupDescription, v2RequestExpenseChange: requestExpenseChange, v2RequestParticipantChange: requestParticipantChange, v2DeleteAccount: deleteAccount,
  v2CreateGuestLink: createGuestLink, v2ListGuestLinks: listGuestLinks, v2RevokeGuestLink: revokeGuestLink,
  v2CreateInvite: createInvite, v2ListInvites: listInvites, v2RevokeInvite: revokeInvite, v2PreviewInvite: previewInvite, v2RedeemInvite: redeemInvite, v2RedeemLegacyCode: redeemLegacyCode,
};


const handler = {
  // `/api/v1/*` is the same-origin mount for the web app: cookie sessions, CSRF and no-store headers. Bare `/v1/*` stays bearer-only for native.
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const viaApi = url.pathname === '/api' || url.pathname.startsWith('/api/');
    if (await overEdgeLimit(env, request)) {
      const limited = errorResponse(commandError('resource-exhausted', 'RATE_LIMITED', 'Too many requests. Try again later.'));
      return noindexOnStaging(env, viaApi ? withApiHeaders(limited) : limited);
    }
    if (viaApi) {
      url.pathname = url.pathname.slice(4) || '/';
      return noindexOnStaging(env, withApiHeaders(await route(request, env, ctx, url, true)));
    }
    return noindexOnStaging(env, await route(request, env, ctx, url, false));
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(cleanupReceipts(env, Date.now()).then((r) => log('receipt-cleanup', { ...r }, 'log')));
    ctx.waitUntil(sweepRequests(env, Date.now()).then((r) => log('request-sweep', { ...r }, 'log')));
    ctx.waitUntil(cleanupExpiredAuth(env.DB, Date.now()).then((r) => log('auth-cleanup', { ...r }, 'log')));
    ctx.waitUntil(executeDueGroupDeletions(env, Date.now()).then((r) => log('group-deletion', { ...r }, 'log')));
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
      if (request.method === 'GET' && url.pathname === '/v1/config') return configResponse(env);
      if (request.method === 'POST' && url.pathname === '/v1/auth/register') return Response.json({ data: await register(env, ip, now) });
      if (request.method === 'POST' && url.pathname === '/v1/auth/refresh') return Response.json({ data: await refresh(env, await readJson(request), ip, now) });
      if (!viaApi) {
        const native = await nativeAuthRoute(env, request, url.pathname, ip, now);
        if (native) return native;
      }
      if (request.method === 'POST' && url.pathname === '/v1/push/release') return Response.json({ data: await releasePushToken(env, await readJson(request)) });
      const call = /^\/v1\/call\/([A-Za-z0-9]{1,64})$/.exec(url.pathname);
      if (request.method === 'POST' && call) {
        const { uid } = await resolvePrincipal(env, request, now, viaApi);
        const handler = Object.hasOwn(CALLS, call[1]) ? CALLS[call[1]] : undefined;
        if (!handler) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown command.');
        return Response.json({ data: await handler(env, uid, await readJson(request), now, ip, publicOrigin, (p) => ctx.waitUntil(p)) });
      }
      const up = /^\/v1\/receipts\/upload\/([A-Za-z0-9_.-]{1,2048})$/.exec(url.pathname);
      if (request.method === 'PUT' && up) {
        try {
          return Response.json({ data: await uploadReceipt(env, request, up[1], now) });
        } catch (e) {
          log('receipt-upload-failed', { name: e instanceof AppError ? e.code : errorName(e), status: e instanceof AppError ? e.http : 500 });
          throw e;
        }
      }
      const rd = /^\/v1\/groups\/([A-Za-z0-9_-]{1,64})\/receipts\/([A-Za-z0-9_-]{1,64})$/.exec(url.pathname);
      if (request.method === 'GET' && rd) return await readReceipt(env, (await resolvePrincipal(env, request, now, viaApi)).uid, rd[1], rd[2]);
      const feed = /^\/v1\/groups\/([A-Za-z0-9_-]{1,64})\/changes$/.exec(url.pathname);
      if (request.method === 'GET' && feed) {
        const { uid } = await resolvePrincipal(env, request, now, viaApi);
        return Response.json({ data: await getChanges(env.DB, uid, feed[1], url.searchParams.get('since'), url.searchParams.get('limit')) });
      }
      const guestLink = /^\/g\/([^/]{1,64})$/.exec(url.pathname);
      if (request.method === 'GET' && guestLink) return guestPage(env, guestLink[1], now, request.headers.get('CF-Connecting-IP') ?? 'unknown', request.headers.get('Accept-Language'));
      // Signed out: an invite's group name only, for the sign-in screen (invites.ts inviteGroupName). POST so the token
      // travels in the body, never in a URL that logs keep.
      if (request.method === 'POST' && url.pathname === '/v1/invites/name') {
        const body = await readJson(request) as { token?: unknown } | null;
        const token = typeof body?.token === 'string' && INVITE_TOKEN.test(body.token) ? body.token : null;
        const name = token ? await inviteGroupName(env, token, now, ip) : null;
        if (name == null) throw commandError('not-found', 'INVITE_INVALID', 'Invite is not valid.');
        return Response.json({ data: { groupName: name } }, { headers: { 'cache-control': 'no-store' } });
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
};

export default withSentry(sentryOptions, handler);
