// Hash routes: #/<page> or #/<page>/<id>. Only ids (uid, group id, case number) ever go in the hash, never an email:
// the hash stays in this browser's history and is never sent to the server.
import { ROLES } from './api';

export interface Route { page: string; param: string | null }

export function parseRoute(hash: string): Route {
  const [page = '', ...rest] = hash.replace(/^#\/?/, '').split('/');
  const raw = rest.join('/');
  let param: string | null = null;
  try { param = raw ? decodeURIComponent(raw) : null; } catch { param = null; }
  return { page, param };
}

export const link = {
  account: (uid: string) => `#/accounts/${encodeURIComponent(uid)}`,
  group: (id: string) => `#/groups/${encodeURIComponent(id)}`,
  case: (id: number) => `#/support/${id}`,
  deletion: (id: string) => `#/danger/${encodeURIComponent(id)}`,
};

const ROLE_NAMES: Record<string, string> = {
  SUPPORT_READONLY: 'Support (read-only)',
  SUPPORT_OPERATOR: 'Support operator',
  OPERATIONS_ADMIN: 'Operations admin',
  SECURITY_ADMIN: 'Security admin',
};
export const roleName = (role: string) => ROLE_NAMES[role] ?? role;

/** Whether `role` meets `need`. The server enforces roles on every route; this only hides controls it would refuse. */
export const atLeast = (role: string, need: string) => {
  const have = (ROLES as readonly string[]).indexOf(role);
  return have >= 0 && have >= (ROLES as readonly string[]).indexOf(need);
};
