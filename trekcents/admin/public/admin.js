// Admin landing. Every support tool now lives in the dashboard at /app/; this page only signs in and forwards.
// Text only (textContent, never innerHTML); the CSP forbids inline script and style.
const $ = (id) => document.getElementById(id);

async function load() {
  let res;
  try { res = await fetch('/admin-api/v1/session', { credentials: 'same-origin' }); }
  catch { $('status').textContent = 'Could not reach the admin service.'; return; }
  if (res.status === 401) {
    // Cloudflare Access already signed this browser in: use it once per tab (it falls back to Google when it can't), then show the button.
    // Same flag as the dashboard, which clears it once a session loads.
    let tried = true;
    try { tried = !!sessionStorage.getItem('ms-admin-auto-signin'); if (!tried) sessionStorage.setItem('ms-admin-auto-signin', '1'); } catch { /* storage blocked: show the button */ }
    if (!tried) { $('status').textContent = 'Signing in…'; location.replace('/admin-api/v1/auth/access'); return; }
    $('status').textContent = 'Sign in required.'; $('signin').hidden = false; return;
  }
  if (!res.ok) { $('status').textContent = 'Not available.'; return; }
  $('status').textContent = 'Signed in. Opening the dashboard…';
  $('go').hidden = false;
  location.replace('/app/');
}
load();
