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
  $('logout').addEventListener('click', async () => {
    await fetch('/admin-api/v1/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { 'X-CSRF-Token': s.csrf } });
    location.reload();
  });
}
load();
