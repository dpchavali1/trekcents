import { isErrorReason, type ErrorReason } from '../../../src/domain/commandErrors';

// `reason`: which of several causes behind a broad `code` it was (details.reason), when it is one this page knows.
export interface ApiError { status: number; code: string; reason?: ErrorReason; server?: { revision: number; doc: unknown }; date?: string; requestId?: string; balanceMinor?: number; currencyCode?: string; groups?: { groupId: string; name: string }[] }
export interface SignInMethods { email: string | null; providers: string[] }
// methods is absent from a Worker older than identity 2.5.
export interface SessionInfo { uid: string; email: string | null; methods?: SignInMethods; csrfToken: string }

// A hung connection must surface as a retryable network failure instead of an endless spinner.
const REQUEST_TIMEOUT_MS = 20_000;

let csrf: string | null = null;
export const setCsrf = (t: string | null) => { csrf = t; };

// The account this page shows. Every request names it, so after another tab signs in as someone else the shared cookie
// can't act or read for this page (ACCOUNT_CHANGED); the page then re-reads its session instead.
let account: string | null = null;
// Bumped whenever the account changes (including sign-out): a request or a save's follow-up started under an older
// generation belongs to an account this page no longer shows, so its result and its 401 are ignored (review 11-07 #1, #2).
let accountGeneration = 0;
export const setAccount = (uid: string | null) => { if (uid !== account) { account = uid; accountGeneration++; } };
export interface AccountSnapshot { uid: string | null; generation: number }
export const accountSnapshot = (): AccountSnapshot => ({ uid: account, generation: accountGeneration });
export const isCurrentAccount = (s: AccountSnapshot) => s.generation === accountGeneration;
export const accountHeaders = (): Record<string, string> => (account ? { 'X-Expected-Account': account } : {});

// Public endpoints whose reply is the same for every account (and for none): a reply arriving after the account changed
// is still valid, so it is never rejected as STALE_ACCOUNT. /v1/config carries the remote kill list, which main.tsx
// fetches at startup while the session restore may already call setAccount (review 11-07 #110).
const ACCOUNT_INDEPENDENT = new Set(['/v1/config']);
const boundToAccount = (path: string) => !path.startsWith('/v1/auth/') && !ACCOUNT_INDEPENDENT.has(path);

export async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = accountHeaders();
  const started = accountGeneration;
  if (method === 'POST') { headers['Content-Type'] = 'application/json'; if (csrf) headers['X-TrekCents-CSRF'] = csrf; }
  const res = await fetch(`/api${path}`, { method, headers, credentials: 'same-origin', cache: 'no-store', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]) : AbortSignal.timeout(REQUEST_TIMEOUT_MS), body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await res.json().catch(() => null) as { data?: T; error?: { details?: { code?: string; reason?: unknown; server?: { revision: number; doc: unknown }; date?: string; requestId?: unknown; balanceMinor?: unknown; currencyCode?: unknown; groups?: unknown } } } | null;
  // Auth endpoints run their own flow (SessionProvider has its own generation) and public ones belong to no account;
  // anything else finishing after the account changed must not hand its data to callers, or expire or re-read the
  // session of the account signed in since.
  if (started !== accountGeneration && boundToAccount(path)) throw { status: 0, code: 'STALE_ACCOUNT' } satisfies ApiError;
  if (!res.ok || !json || json.data === undefined) {
    // A rejected authenticated request means the page must stop showing private data.
    // Auth endpoints have their own flow (including expected 401s for bad sign-in codes).
    if (res.status === 401 && !path.startsWith('/v1/auth/')) window.dispatchEvent(new Event('trekcents:session-expired'));
    const d = json?.error?.details;
    if (d?.code === 'ACCOUNT_CHANGED') window.dispatchEvent(new Event('trekcents:account-changed'));
    throw { status: res.status, code: d?.code ?? 'UNKNOWN', reason: isErrorReason(d?.reason) ? d.reason : undefined, server: d?.server, date: d?.date, requestId: typeof d?.requestId === 'string' ? d.requestId : undefined, balanceMinor: typeof d?.balanceMinor === 'number' ? d.balanceMinor : undefined, currencyCode: typeof d?.currencyCode === 'string' ? d.currencyCode : undefined, groups: Array.isArray(d?.groups) ? d.groups as { groupId: string; name: string }[] : undefined } satisfies ApiError;
  }
  return json.data;
}

export const getSession = () => request<SessionInfo>('GET', '/v1/auth/session');
export const getConfig = () => request<unknown>('GET', '/v1/config');
export const getAuthMethods = () => request<{ email: boolean }>('GET', '/v1/auth/methods');
// turnstileToken: Cloudflare human check (docs/TURNSTILE_PLAN.md); the Worker requires it only once TURNSTILE_ENFORCE is on.
export const startEmail = (email: string, turnstileToken?: string | null) => request<{ sent: true }>('POST', '/v1/auth/email/start', turnstileToken ? { email, turnstileToken } : { email });
export const verifyEmail = (email: string, code: string) => request<{ uid: string; csrfToken: string }>('POST', '/v1/auth/email/verify', { email, code });
export const linkPhone = (code: string) => request<{ uid: string }>('POST', '/v1/auth/link', { code });
export const createRecoveryCode = () => request<{ code: string; expiresAt: number }>('POST', '/v1/auth/recovery-code', {});
export const logoutRequest = () => request<{ ok: true }>('POST', '/v1/auth/logout', {});

// Same names and bodies as the mobile callables (`POST /v1/call/:name`).
export const call = <T>(name: string, body: unknown, signal?: AbortSignal) => request<T>('POST', `/v1/call/${name}`, body, signal);
