// Admin landing. Every support tool now lives in the dashboard at /app/; this page only signs in and forwards.
// Text only (textContent, never innerHTML); the CSP forbids inline script and style.
const $ = (id) => document.getElementById(id);

async function load() {
  let res;
  try { res = await fetch('/admin-api/v1/session', { credentials: 'same-origin' }); }
  catch { $('status').textContent = 'Could not reach the admin service.'; return; }
  if (res.status === 401) { $('status').textContent = 'Sign in required.'; $('signin').hidden = false; return; }
  if (!res.ok) { $('status').textContent = 'Not available.'; return; }
  $('status').textContent = 'Signed in. Opening the dashboard…';
  $('go').hidden = false;
  location.replace('/app/');
}
load();
