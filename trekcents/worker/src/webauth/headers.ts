// Added to every /api response. API JSON must never be cached by a browser or shared cache (it carries per-user data).
export function withApiHeaders(res: Response): Response {
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'private, no-store');
  out.headers.set('X-Content-Type-Options', 'nosniff');
  out.headers.set('Referrer-Policy', 'no-referrer');
  out.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  out.headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  out.headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  return out;
}
