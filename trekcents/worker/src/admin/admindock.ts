import { b64url, fromB64url, timingSafeEqual } from '../crypto';
import { readCookie, setCookie, clearCookie } from '../webauth/cookies';
import type { AdminEnv } from './env';

export const DOCK_OPEN_PATH = '/admin-api/v1/admindock/open';
const COOKIE = '__Host-ms_admindock_browser';
const statePattern = /^[A-Za-z0-9_-]{16,256}$/;
const allowed = new Set(['client_id', 'redirect_uri', 'response_type', 'scope', 'state', 'nonce', 'code_challenge', 'code_challenge_method', 'prompt', 'hd']);
const secure = (r: Response) => { r.headers.set('Cache-Control', 'private, no-store'); r.headers.set('Referrer-Policy', 'no-referrer'); return r; };
const unavailable = () => secure(new Response('Not available', { status: 400 }));
async function sign(env: AdminEnv, value: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.ADMIN_SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`admindock-browser-v1:${env.ADMIN_ORIGIN}:${value}`)));
}
export function validateDockAuthorization(raw: string, env: Pick<AdminEnv, 'ADMIN_ORIGIN' | 'ADMIN_GOOGLE_CLIENT_ID'>): URL {
  if (!raw || raw.length > 8192) throw new Error('Invalid authorization request');
  const u = new URL(raw);
  if (u.origin !== 'https://accounts.google.com' || u.pathname !== '/o/oauth2/v2/auth' || u.username || u.password || u.hash) throw new Error('Invalid authorization request');
  for (const key of u.searchParams.keys()) if (!allowed.has(key) || u.searchParams.getAll(key).length !== 1) throw new Error('Invalid request');
  if (u.searchParams.get('client_id') !== env.ADMIN_GOOGLE_CLIENT_ID || !env.ADMIN_GOOGLE_CLIENT_ID ||
      u.searchParams.get('redirect_uri') !== `${env.ADMIN_ORIGIN}/admin-api/v1/auth/callback` ||
      u.searchParams.get('response_type') !== 'code' || u.searchParams.get('code_challenge_method') !== 'S256' ||
      !/^[A-Za-z0-9_-]{43}$/.test(u.searchParams.get('code_challenge') ?? '') || !statePattern.test(u.searchParams.get('state') ?? '')) throw new Error('Invalid request');
  const scopes = new Set((u.searchParams.get('scope') ?? '').split(' '));
  if (scopes.size !== 2 || !scopes.has('openid') || !scopes.has('email')) throw new Error('Invalid scope');
  return u;
}
export async function openDockBrowser(request: Request, env: AdminEnv, now: number): Promise<Response> {
  if (env.ADMINDOCK_ENABLED !== 'true') return new Response('Not found', { status: 404 });
  try {
    const source = new URL(request.url);
    if (source.searchParams.getAll('authorization').length !== 1) return unavailable();
    const target = validateDockAuthorization(source.searchParams.get('authorization') ?? '', env);
    const payload = b64url(new TextEncoder().encode(JSON.stringify({ state: target.searchParams.get('state'), exp: now + 600_000 })));
    const marker = `${payload}.${await sign(env, payload)}`;
    return secure(new Response(null, { status: 303, headers: { Location: target.toString(), 'Set-Cookie': setCookie(COOKIE, marker, 600) } }));
  } catch { return unavailable(); }
}
export async function dockBrowserCallback(request: Request, env: AdminEnv, now: number): Promise<Response | null> {
  if (env.ADMINDOCK_ENABLED !== 'true') return null;
  const marker = readCookie(request, COOKIE);
  if (!marker) return null;
  try {
    const parts = marker.split('.');
    if (parts.length !== 2 || !timingSafeEqual(parts[1], await sign(env, parts[0]))) return null;
    const p = JSON.parse(new TextDecoder().decode(fromB64url(parts[0])));
    const url = new URL(request.url);
    const state = url.searchParams.get('state') ?? '';
    if (url.pathname !== '/admin-api/v1/auth/callback' || typeof p.exp !== 'number' || p.exp <= now || p.exp > now + 600_000 ||
        typeof p.state !== 'string' || !statePattern.test(state) || !statePattern.test(p.state) || !timingSafeEqual(state, p.state) || url.searchParams.getAll('state').length !== 1) return null;
    const code = url.searchParams.get('code');
    if (code && (code.length > 2048 || url.searchParams.getAll('code').length !== 1)) return null;
    if (!code && !url.searchParams.get('error')) return null;
    const target = new URL('admindock://oauth/monisplit');
    target.searchParams.set('state', state);
    target.searchParams.set(code ? 'code' : 'error', code ?? 'access_denied');
    return secure(new Response(null, { status: 303, headers: { Location: target.toString(), 'Set-Cookie': clearCookie(COOKIE) } }));
  } catch { return null; }
}
