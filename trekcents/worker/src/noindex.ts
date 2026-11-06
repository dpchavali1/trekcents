import { environmentName, type Env } from './env';

// Staging is public (custom domain), so keep search engines from indexing it. Static assets get the same header from
// web/public/_headers; that file never applies to responses the Worker builds (/v1, /api, /join, /g), hence this.
export function noindexOnStaging(env: Env, res: Response): Response {
  if (environmentName(env) !== 'staging') return res;
  const out = new Response(res.body, res); // headers of fetched/asset responses can be immutable
  out.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return out;
}
