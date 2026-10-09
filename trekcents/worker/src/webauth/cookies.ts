export const SESSION_COOKIE = '__Host-trekcents_session';
export const FLOW_COOKIE = '__Host-trekcents_flow';

export function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim() || null;
  }
  return null;
}

// __Host- requires Secure, Path=/ and no Domain. Lax (not Strict) because the Google callback is a cross-site top-level redirect.
export const setCookie = (name: string, value: string, maxAgeSec: number) =>
  `${name}=${value}; Max-Age=${maxAgeSec}; Path=/; Secure; HttpOnly; SameSite=Lax`;
export const clearCookie = (name: string) => setCookie(name, '', 0);
