// Where the seed script may send data (identity design, phase 1 item 13). An allowlist of nonproduction deployments, each
// with the environment its Worker must report; anything else is refused, and there is no production override.
export const STAGING = 'https://staging.monisplit.com';

export class TargetError extends Error {}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The allowlisted origin for an --api value and the environments its Worker may report, or a TargetError. */
export function allowedTarget(api: string): { origin: string; environments: string[] } {
  let u: URL;
  try { u = new URL(api); } catch { throw new TargetError(`--api is not a URL: ${api}`); }
  if (u.username || u.password || u.search || u.hash || u.pathname.replace(/\/+$/, '') !== '') {
    throw new TargetError(`--api must be a bare origin such as ${STAGING}, not ${api}.`);
  }
  if (u.origin === STAGING) return { origin: u.origin, environments: ['staging'] };
  if ((u.protocol === 'http:' || u.protocol === 'https:') && LOOPBACK.has(u.hostname)) return { origin: u.origin, environments: ['development', 'test'] };
  throw new TargetError(`Refusing to seed ${u.origin}: only ${STAGING} and a local Worker (localhost) are allowed.`);
}

/**
 * Before anything is created: the allowlisted origin must answer /v1/config itself (no redirects) and name an environment
 * allowed for that origin. The host check is what matters; the reported environment catches a staging hostname that has
 * been pointed at the production Worker.
 */
export async function verifyTarget(api: string, fetchImpl: typeof fetch = fetch): Promise<{ origin: string; environment: string; featuresOff: string[] }> {
  const { origin, environments } = allowedTarget(api);
  let body: { data?: { environment?: unknown; featuresOff?: unknown } };
  try {
    const res = await fetchImpl(`${origin}/v1/config`, { redirect: 'error' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    body = await res.json() as typeof body;
  } catch (e) { throw new TargetError(`Cannot verify ${origin}/v1/config: ${(e as Error).message}`); }
  const environment = body.data?.environment;
  if (typeof environment !== 'string' || !environments.includes(environment)) {
    throw new TargetError(`Refusing to seed ${origin}: it reports environment ${JSON.stringify(environment ?? null)}, expected ${environments.join(' or ')}.`);
  }
  const off = body.data?.featuresOff;
  return { origin, environment, featuresOff: Array.isArray(off) ? off.filter((n): n is string => typeof n === 'string') : [] };
}
