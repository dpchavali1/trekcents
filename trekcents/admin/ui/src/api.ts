import type { TrafficRange, WebsiteRange, WebsiteTraffic } from '../../../src/domain/adminTraffic';

// Thin client for the admin API. Everything here is a GET except sign-out; the server enforces the role on every route.
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

export interface Session { admin: { id: string; email: string; role: string }; environment: string; csrf: string; expiresAt: number }
export interface Overview { generatedAt: number; latest: Record<string, number>; spark: Record<string, number[]> }
export interface Series { metric: string; days: number; points: { day: number; value: number }[] }
export interface Health {
  environment: string; generatedAt: number; database: { ok: boolean; pingMs: number };
  totals: { devices: number; webIdentities: number; groups: number; expenses: number };
  sessions: { webActive: number; nativeActive: number }; receipts: Record<string, number>;
  cleanup: { expiredAuthFlows: number; rateLimitRows: number }; adminAudit: { rows: number; lastId: number | null; lastAt: number | null };
}
export interface Job { job: string; startedAt: number; durationMs: number; ok: boolean; detail: Record<string, unknown> }
export interface GroupRow { groupId: string; createdAt: number; currency: string; members: number; participants: number; expenses: number; lastActivityAt: number | null; deletion: string | null }
export interface GroupPage { page: number; pageSize: number; hasMore: boolean; groups: GroupRow[] }
export interface IntegritySummary { groupsChecked: number; groupsWithIssues: number; byCode: Record<string, number>; affected: { groupId: string; codes: string[] }[]; orphanAccessRows: number; orphanRows: number; truncated: boolean }

export interface Alert { id: string; severity: 'critical' | 'warning' | 'info'; title: string; detail: string }
export interface AuditVerify { ok: boolean; rowsChecked: number; firstId: number | null; firstBadId: number | null; truncated: boolean; checkpoint: { lastId: number; ok: boolean } | null }

export interface AdminRow { id: string; email: string; role: string; disabled: boolean; bound: boolean }
export interface Cohort { weekStart: number; size: number; retained: number[] }
export interface AccountView {
  uid: string; locked: { at: number } | null; device: { createdAt: number; lastSeenAt: number } | null;
  identities: { provider: string; email: string | null; emailVerified: boolean; createdAt: number; lastLoginAt: number; disabled: boolean }[];
  activeSessions: { web: number; native: number }; groups: { groupId: string; role: string; joinedAt: number }[];
}
export interface AccountListRow { uid: string; provider: string; email: string | null; signedUpAt: number; lastLoginAt: number; disabled: boolean; activeGroups: number; allGroups: number }
export interface AccountListPage { page: number; pageSize: number; hasMore: boolean; total: number; accounts: AccountListRow[] }
export interface AccountGroupRow { groupId: string; name: string | null; role: string; joinedAt: number; revokedAt: number | null; leftAt: number | null; members: number; createdAt: number | null }
export interface CaseRow { ref: string; id: number; category: string; status: string; summary: string; accountUid: string | null; groupId: string | null; openedBy: string; createdAt: number; updatedAt: number; closedAt: number | null }
export interface CaseEvent { at: number; by: string; kind: string; note: string | null }
export interface AuditRow { id: number; at: number; adminId: string | null; role: string | null; action: string; targetType: string | null; targetId: string | null; reasonCode: string | null }
export interface AuditPage { page: number; hasMore: boolean; rows: AuditRow[] }
export interface LockRow { uid: string; at: number; by: string | null; reasonCode: string | null }
export interface Deletion { groupId: string; status: string; scheduledAt: number; executeAfter: number; reasonCode: string; cancelledAt: number | null; doneAt: number | null }
export interface DeletionPreview { groupId: string; counts: Record<string, number>; schedule: Deletion | null; wouldExecuteAfter: number }
export interface GroupView {
  groupId: string; currency: string; createdAt: number; revision: number; nextSeq: number; lastActivityAt: number; claimApproval: boolean;
  counts: { members: number; owners: number; participants: number; expenses: number; deletedExpenses: number; activeInvites: number };
  receipts: Record<string, number>;
}
export interface GroupIntegrity { groupId: string; result: 'PASS' | 'ISSUES'; issues: { code: string; entityType: string; entityId: string }[]; scanned: { expenses: number; truncated: boolean } }
export interface InviteRow { inviteId: string; role: string; createdAt: number; expiresAt: number; uses: number; maxUses: number; state: string }
export interface SessionRow { kind: 'web' | 'native'; ref: string; createdAt: number; lastUsedAt: number }
export interface SyncView {
  uid: string; deviceLastSeenAt: number | null; push: { registered: boolean; tokens: number; newestAt: number | null; stale: boolean };
  groups: { groupId: string; role: string; serverRevision: number; nextSeq: number; updatedAt: number }[];
}
export const CASE_CATEGORIES = ['sign-in', 'account-recovery', 'invite', 'sync', 'receipt', 'notification', 'deletion', 'membership', 'settlement', 'other'] as const;
export const CASE_STATUSES = ['open', 'waiting', 'closed'] as const;
export const ROLES = ['SUPPORT_READONLY', 'SUPPORT_OPERATOR', 'OPERATIONS_ADMIN', 'SECURITY_ADMIN'] as const;
export const REASONS = ['COMPROMISE', 'USER_REQUEST', 'SUPPORT_CASE', 'ABUSE', 'OTHER'] as const;

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`/admin-api/v1${path}`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  if (!res.ok) {
    let code = 'ERROR';
    try { code = ((await res.json()) as { error?: { code?: string } }).error?.code ?? code; } catch { /* non-JSON error body */ }
    throw new ApiError(res.status, code);
  }
  return (await res.json()) as T;
}

async function send(csrf: string, path: string, body: Record<string, unknown>): Promise<unknown> {
  const res = await fetch(`/admin-api/v1${path}`, {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify(body),
  });
  if (!res.ok) {
    let message = 'The action failed.';
    try { message = ((await res.json()) as { error?: { message?: string } }).error?.message ?? message; } catch { /* non-JSON error body */ }
    throw new ApiError(res.status, message);
  }
  try { return await res.json(); } catch { return null; }
}

/** Server keys live 24 hours; renew well before, so a stale retry is never mistaken for a fresh action. */
const KEY_REUSE_MS = 12 * 60 * 60_000;
const pendingKeys = new Map<string, { key: string; at: number }>();

/**
 * One idempotency key per confirmed action, kept until the server gives a definite answer. Retrying the very same action
 * (same route, target, payload, reason) after a lost response or a 5xx reuses the key, so the server replays its result
 * instead of acting twice. Any change to the request is a different action and gets a new key; the server refuses a key
 * reused for another request.
 */
export function idempotencyKeyFor(request: Record<string, unknown>, now = Date.now()): { key: string; settle: (definite: boolean) => void } {
  const id = JSON.stringify(Object.keys(request).sort().map((k) => [k, request[k]]));
  let entry = pendingKeys.get(id);
  if (!entry || now - entry.at > KEY_REUSE_MS) {
    entry = { key: crypto.randomUUID().replace(/-/g, ''), at: now };
    pendingKeys.set(id, entry);
  }
  const mine = entry;
  return { key: mine.key, settle: (definite) => { if (definite && pendingKeys.get(id) === mine) pendingKeys.delete(id); } };
}

export const api = {
  session: () => get<Session>('/session'),
  websiteTraffic: (days: WebsiteRange) => get<WebsiteTraffic>(`/insights/website?days=${days}`),
  overview: () => get<Overview>('/insights/overview'),
  series: (metric: string, days = 30) => get<Series>(`/insights/timeseries?metric=${encodeURIComponent(metric)}&days=${days}`),
  completedSeries: (metric: string, days: TrafficRange) => get<Series>(`/insights/timeseries?metric=${encodeURIComponent(metric)}&days=${days}&complete=1`),
  health: () => get<Health>('/health'),
  jobs: () => get<{ jobs: Job[] }>('/ops/jobs'),
  groups: (page: number, sort: 'created' | 'activity') => get<GroupPage>(`/insights/groups?page=${page}&sort=${sort}`),
  alerts: () => get<{ alerts: Alert[]; evaluatedAt: number }>('/ops/alerts'),
  auditVerify: () => get<AuditVerify>('/ops/audit-verify'),
  integrity: () => get<IntegritySummary>('/ops/integrity-summary'),
  admins: () => get<{ admins: AdminRow[] }>('/admins'),
  retention: () => get<{ cohorts: Cohort[] }>('/insights/retention'),
  lookupAccount: (kind: 'email' | 'uid', q: string) => get<{ accounts: AccountView[] }>(`/accounts/lookup?${kind}=${encodeURIComponent(q)}`),
  accountList: (page: number) => get<AccountListPage>(`/accounts/list?page=${page}`),
  accountGroups: (uid: string, page = 0) => get<{ uid: string; page: number; pageSize: number; hasMore: boolean; groups: AccountGroupRow[] }>(`/accounts/groups?uid=${encodeURIComponent(uid)}&page=${page}`),
  lookupGroup: (id: string) => get<GroupView>(`/groups/lookup?id=${encodeURIComponent(id)}`),
  groupIntegrity: (id: string) => get<GroupIntegrity>(`/groups/integrity?id=${encodeURIComponent(id)}`),
  groupInvites: (id: string) => get<{ groupId: string; invites: InviteRow[] }>(`/groups/invites?id=${encodeURIComponent(id)}`),
  accountSessions: (uid: string) => get<{ uid: string; sessions: SessionRow[]; pushTokens: number; note: string }>(`/accounts/sessions?uid=${encodeURIComponent(uid)}`),
  accountSync: (uid: string) => get<SyncView>(`/accounts/sync?uid=${encodeURIComponent(uid)}`),
  maintenanceDryRun: () => get<{ wouldRemove: Record<string, number> }>('/maintenance/dry-run'),
  orphans: () => get<{ counts: Record<string, number>; total: number }>('/maintenance/orphans'),
  cases: (status: string) => get<{ cases: CaseRow[] }>(`/cases?status=${status}`),
  caseDetail: (id: number) => get<{ case: CaseRow; events: CaseEvent[] }>(`/cases/get?id=${id}`),
  audit: (page: number, action: string, admin: string) => get<AuditPage>(`/security/audit?page=${page}&action=${encodeURIComponent(action)}&admin=${encodeURIComponent(admin)}`),
  signInDenials: () => get<{ last24h: number; last7d: number }>('/security/sign-in-denials'),
  locks: () => get<{ locks: LockRow[] }>('/security/locks'),
  deletions: () => get<{ deletions: Deletion[] }>('/groups/deletions'),
  deletionPreview: (id: string) => get<DeletionPreview>(`/groups/deletion/preview?id=${encodeURIComponent(id)}`),
  /** Case operations: no typed confirm, the server audits each one. */
  post: (csrf: string, path: string, body: Record<string, unknown>) => send(csrf, path, body),
  async act(csrf: string, path: string, body: Record<string, unknown>, confirm: string, reasonCode: string): Promise<unknown> {
    const request = { ...body, confirm, reasonCode };
    const { key, settle } = idempotencyKeyFor({ path, ...request });
    try {
      const out = await send(csrf, path, { ...request, idempotencyKey: key });
      settle(true);
      return out;
    } catch (e) {
      // A 4xx is a definite refusal (nothing ran); a network failure or 5xx may have committed, so keep the key for the retry.
      settle(e instanceof ApiError && e.status >= 400 && e.status < 500);
      throw e;
    }
  },
  async logout(csrf: string) {
    await fetch('/admin-api/v1/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { 'X-CSRF-Token': csrf } });
  },
};
