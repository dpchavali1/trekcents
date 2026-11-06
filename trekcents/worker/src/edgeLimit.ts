import type { Env } from './env';

// Coarse per-IP gate in front of everything the Worker handles, kept in memory at the Cloudflare location (no D1 write).
// A flood is turned away here before the D1 limiters in ratelimit.ts, which write a row on every request, rejected or not,
// and could otherwise spend the database's daily write budget. The zone's WAF rate rule is the first line; this one also
// covers traffic that rule doesn't match. Requests without CF-Connecting-IP (tests, local dev) and binding errors pass.
export async function overEdgeLimit(env: Env, request: Request): Promise<boolean> {
  const ip = request.headers.get('CF-Connecting-IP');
  if (!ip || !env.EDGE_LIMIT) return false;
  try {
    return !(await env.EDGE_LIMIT.limit({ key: ip })).success;
  } catch {
    return false; // fail open: the D1 limiters still apply
  }
}
