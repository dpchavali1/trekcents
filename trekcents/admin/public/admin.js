// Admin shell. Text only (textContent, never innerHTML); the CSP forbids inline script and style.
const $ = (id) => document.getElementById(id);
const show = (id, on) => { $(id).hidden = !on; };

async function load() {
  let res;
  try { res = await fetch('/admin-api/v1/session', { credentials: 'same-origin' }); }
  catch { $('status').textContent = 'Could not reach the admin service.'; return; }
  if (res.status === 401) { $('status').textContent = 'Sign in required.'; show('signin', true); return; }
  if (!res.ok) { $('status').textContent = 'Not available.'; return; }
  const s = await res.json();
  $('who').textContent = s.admin.email;
  $('role').textContent = s.admin.role;
  $('env').textContent = s.environment;
  $('status').textContent = '';
  show('session', true);
  const get = async (path) => {
    const r = await fetch(path, { credentials: 'same-origin' });
    const body = await r.json().catch(() => ({}));
    return r.ok ? JSON.stringify(body, null, 2) : (body.error?.message ?? 'Not available.');
  };
  get('/admin-api/v1/health').then((t) => { $('health').textContent = t; });
  $('lookup').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const kind = $('kind').value, q = encodeURIComponent($('q').value.trim());
    $('result').textContent = await get(kind === 'group' ? `/admin-api/v1/groups/lookup?id=${q}` : `/admin-api/v1/accounts/lookup?${kind}=${q}`);
  });
  $('logout').addEventListener('click', async () => {
    await fetch('/admin-api/v1/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { 'X-CSRF-Token': s.csrf } });
    location.reload();
  });
}
load();
