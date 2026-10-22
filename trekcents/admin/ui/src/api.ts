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
export interface IntegritySummary { groupsChecked: number; groupsWithIssues: number; byCode: Record<string, number>; affected: { groupId: string; codes: string[] }[]; orphanAccessRows: number; truncated: boolean }

export interface Alert { id: string; severity: 'critical' | 'warning' | 'info'; title: string; detail: string }
export interface AuditVerify { ok: boolean; rowsChecked: number; firstId: number | null; firstBadId: number | null; truncated: boolean; checkpoint: { lastId: number; ok: boolean } | null }

export interface AdminRow { id: string; email: string; role: string; disabled: boolean; bound: boolean }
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

export const api = {
  session: () => get<Session>('/session'),
  overview: () => get<Overview>('/insights/overview'),
  series: (metric: string, days = 30) => get<Series>(`/insights/timeseries?metric=${encodeURIComponent(metric)}&days=${days}`),
  health: () => get<Health>('/health'),
  jobs: () => get<{ jobs: Job[] }>('/ops/jobs'),
  groups: (page: number, sort: 'created' | 'activity') => get<GroupPage>(`/insights/groups?page=${page}&sort=${sort}`),
  alerts: () => get<{ alerts: Alert[]; evaluatedAt: number }>('/ops/alerts'),
  auditVerify: () => get<AuditVerify>('/ops/audit-verify'),
  integrity: () => get<IntegritySummary>('/ops/integrity-summary'),
  admins: () => get<{ admins: AdminRow[] }>('/admins'),
  async act(csrf: string, path: string, body: Record<string, unknown>, confirm: string, reasonCode: string) {
    const res = await fetch(`/admin-api/v1${path}`, {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify({ ...body, confirm, reasonCode, idempotencyKey: crypto.randomUUID().replace(/-/g, '') }),
    });
    if (!res.ok) {
      let message = 'The action failed.';
      try { message = ((await res.json()) as { error?: { message?: string } }).error?.message ?? message; } catch { /* non-JSON error body */ }
      throw new ApiError(res.status, message);
    }
  },
  async logout(csrf: string) {
    await fetch('/admin-api/v1/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { 'X-CSRF-Token': csrf } });
  },
};
