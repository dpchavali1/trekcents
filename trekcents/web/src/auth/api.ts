export interface ApiError { status: number; code: string; server?: { revision: number; doc: unknown }; date?: string; requestId?: string; balanceMinor?: number; currencyCode?: string; groups?: { groupId: string; name: string }[] }
export interface SignInMethods { email: string | null; providers: string[] }
// methods is absent from a Worker older than identity 2.5.
export interface SessionInfo { uid: string; email: string | null; methods?: SignInMethods; /** A Google account whose address also signs in to a separate email-code account. */ emailAccountElsewhere?: boolean; csrfToken: string }

// A hung connection must surface as a retryable network failure instead of an endless spinner.
const REQUEST_TIMEOUT_MS = 20_000;

let csrf: string | null = null;
export const setCsrf = (t: string | null) => { csrf = t; };

// The account this page shows. Every request names it, so after another tab signs in as someone else the shared cookie
// can't act or read for this page (ACCOUNT_CHANGED); the page then re-reads its session instead.
let account: string | null = null;
export const setAccount = (uid: string | null) => { account = uid; };
export const accountHeaders = (): Record<string, string> => (account ? { 'X-Expected-Account': account } : {});

export async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = accountHeaders();
  if (method === 'POST') { headers['Content-Type'] = 'application/json'; if (csrf) headers['X-TrekCents-CSRF'] = csrf; }
  const res = await fetch(`/api${path}`, { method, headers, credentials: 'same-origin', cache: 'no-store', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]) : AbortSignal.timeout(REQUEST_TIMEOUT_MS), body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await res.json().catch(() => null) as { data?: T; error?: { details?: { code?: string; server?: { revision: number; doc: unknown }; date?: string; requestId?: unknown; balanceMinor?: unknown; currencyCode?: unknown; groups?: unknown } } } | null;
  if (!res.ok || !json || json.data === undefined) {
    // A rejected authenticated request means the page must stop showing private data.
    // Auth endpoints have their own flow (including expected 401s for bad sign-in codes).
    if (res.status === 401 && !path.startsWith('/v1/auth/')) window.dispatchEvent(new Event('trekcents:session-expired'));
    const d = json?.error?.details;
    if (d?.code === 'ACCOUNT_CHANGED') window.dispatchEvent(new Event('trekcents:account-changed'));
    throw { status: res.status, code: d?.code ?? 'UNKNOWN', server: d?.server, date: d?.date, requestId: typeof d?.requestId === 'string' ? d.requestId : undefined, balanceMinor: typeof d?.balanceMinor === 'number' ? d.balanceMinor : undefined, currencyCode: typeof d?.currencyCode === 'string' ? d.currencyCode : undefined, groups: Array.isArray(d?.groups) ? d.groups as { groupId: string; name: string }[] : undefined } satisfies ApiError;
  }
  return json.data;
}

export const getSession = () => request<SessionInfo>('GET', '/v1/auth/session');
export const getConfig = () => request<unknown>('GET', '/v1/config');
export const getAuthMethods = () => request<{ email: boolean; google: boolean }>('GET', '/v1/auth/methods');
export const startEmail = (email: string) => request<{ sent: true }>('POST', '/v1/auth/email/start', { email });
export const verifyEmail = (email: string, code: string) => request<{ uid: string; csrfToken: string }>('POST', '/v1/auth/email/verify', { email, code });
export const linkPhone = (code: string) => request<{ uid: string }>('POST', '/v1/auth/link', { code });
export const createRecoveryCode = () => request<{ code: string; expiresAt: number }>('POST', '/v1/auth/recovery-code', {});
export const logoutRequest = () => request<{ ok: true }>('POST', '/v1/auth/logout', {});
export const googleEnrollUrl = (returnTo: string) => `/api/v1/auth/google/enroll?returnTo=${encodeURIComponent(returnTo)}`;
export const googleStartUrl = (returnTo: string) => `/api/v1/auth/google/start?returnTo=${encodeURIComponent(returnTo)}`;

// Same names and bodies as the mobile callables (`POST /v1/call/:name`).
export const call = <T>(name: string, body: unknown) => request<T>('POST', `/v1/call/${name}`, body);
