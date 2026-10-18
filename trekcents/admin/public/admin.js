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
  $('diagnose').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const q = encodeURIComponent($('dq').value.trim());
    const path = { integrity: `groups/integrity?id=${q}`, sync: `accounts/sync?uid=${q}`, sessions: `accounts/sessions?uid=${q}`, invites: `groups/invites?id=${q}` }[$('dkind').value];
    $('dresult').textContent = await get(`/admin-api/v1/${path}`);
  });
  if (s.admin.role !== 'SUPPORT_READONLY') {
    show('ops', true);
    // Hide what the server would refuse (it still enforces roles; this is only so nobody is offered a dead control).
    const rank = { SUPPORT_READONLY: 0, SUPPORT_OPERATOR: 1, OPERATIONS_ADMIN: 2, SECURITY_ADMIN: 3 };
    const need = { ops: 2, sec: 3 };
    document.querySelectorAll('[data-min]').forEach((el) => { if (rank[s.admin.role] < need[el.dataset.min]) el.remove(); });
    const post = async (path, body) => {
      const r = await fetch(`/admin-api/v1/${path}`, { method: 'POST', credentials: 'same-origin', headers: { 'X-CSRF-Token': s.csrf, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const out = await r.json().catch(() => ({}));
      return r.ok ? JSON.stringify(out, null, 2) : (out.error?.message ?? 'Not available.');
    };
    for (const c of ['sign-in', 'account-recovery', 'invite', 'sync', 'receipt', 'notification', 'deletion', 'membership', 'settlement', 'other']) $('ccat').add(new Option(c, c));
    // One key per form load: pressing the button twice replays instead of repeating.
    let key = crypto.randomUUID().replaceAll('-', '');
    $('act').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const k = $('akind').value, v = $('a1').value.trim();
      const common = { reasonCode: $('reason').value, idempotencyKey: key, confirm: $('confirm').value.trim() };
      const [path, body] = k === 'sessions-all' ? ['accounts/sessions/revoke', { ...common, uid: v, scope: 'all' }]
        : k === 'push' ? ['accounts/push/clear', { ...common, uid: v }]
        : k === 'gdel' ? ['groups/deletion/schedule', { ...common, groupId: v }]
        : k === 'gcancel' ? ['groups/deletion/cancel', { ...common, groupId: v }]
        : k === 'lock' ? ['accounts/lock', { ...common, uid: v }]
        : k === 'unlock' ? ['accounts/unlock', { ...common, uid: v }]
        : ['groups/invites/revoke', { ...common, groupId: v, inviteId: $('a2').value.trim() }];
      $('aresult').textContent = await post(path, body);
      key = crypto.randomUUID().replaceAll('-', '');
    });
    $('gpreview').addEventListener('click', async () => { $('mresult').textContent = await get(`/admin-api/v1/groups/deletion/preview?id=${encodeURIComponent($('a1').value.trim())}`); });
    $('glist').addEventListener('click', async () => { $('mresult').textContent = await get('/admin-api/v1/groups/deletions'); });
    $('mdry').addEventListener('click', async () => { $('mresult').textContent = await get('/admin-api/v1/maintenance/dry-run'); });
    $('newcase').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      $('cresult').textContent = await post('cases/create', { category: $('ccat').value, summary: $('csum').value.trim(), accountUid: $('cuid').value.trim(), groupId: $('cgrp').value.trim() });
    });
    $('cases').addEventListener('click', async () => { $('cresult').textContent = await get('/admin-api/v1/cases?status=open'); });
  }
  $('logout').addEventListener('click', async () => {
    await fetch('/admin-api/v1/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { 'X-CSRF-Token': s.csrf } });
    location.reload();
  });
}
load();
