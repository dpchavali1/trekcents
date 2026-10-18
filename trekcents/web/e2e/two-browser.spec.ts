import { expect, test, type Page } from '@playwright/test';

// Spec §38: two browser contexts, one group. Invite creation and access revocation have no web UI yet, so those two steps
// call the same commands the mobile app uses, through A's own cookie session (with its CSRF token).
const stamp = Date.now().toString(36);
const emailA = `a-${stamp}@e2e.test`;
const emailB = `b-${stamp}@e2e.test`;

async function signIn(page: Page, email: string, returnTo = '/') {
  // Mock auth mode (worker/src/webauth/email.ts) fixes the emailed code, so the real email form can be driven.
  if (returnTo !== '/sign-in') await page.goto('/sign-in'); // '/sign-in': already there (a pending invite resumes after sign-in)
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await page.getByLabel('6-digit code').fill('424242');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  if (returnTo === '/') await expect(page.getByRole('heading', { name: 'Your groups' })).toBeVisible();
}

async function command<T = any>(page: Page, name: string, body: object): Promise<{ status: number; json: any }> {
  return page.evaluate(async ([n, b]) => {
    const s = await (await fetch('/api/v1/auth/session', { credentials: 'same-origin' })).json();
    const res = await fetch(`/api/v1/call/${n}`, {
      method: 'POST', credentials: 'same-origin',
      // The web names the account every call is for (identity phase 1); without it the Worker answers ACCOUNT_CHANGED.
      headers: { 'Content-Type': 'application/json', 'X-TrekCents-CSRF': s.data.csrfToken, 'X-Expected-Account': s.data.uid }, body: JSON.stringify(b),
    });
    return { status: res.status, json: await res.json() };
  }, [name, body] as const);
}

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true }).click();

const addExpense = async (page: Page, amount: string, description: string) => {
  await page.getByRole('button', { name: 'Add expense', exact: true }).click();
  await page.getByRole('textbox', { name: 'Amount', exact: true }).fill(amount);
  await page.getByRole('textbox', { name: 'Description', exact: true }).fill(description);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
};

test('two people, one group: join, edit, conflict, revoke', async ({ browser, browserName }) => {
  // Quarantined (F19): on CI's Linux Firefox a page.reload() here sometimes never fires `load` (the 1-min timeout,
  // both attempts; 2 of the last 6 runs). Not reproducible on macOS Firefox. Still runs in Chromium and WebKit everywhere.
  test.skip(browserName === 'firefox' && process.platform === 'linux', 'F19: intermittent reload hang on Linux Firefox');
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();

  // 1. A creates a group.
  await signIn(a, emailA);
  await expect(a.getByRole('heading', { name: 'Your groups' })).toBeVisible();
  await a.getByLabel('Group name').fill('E2E Goa');
  await a.getByLabel('Your name in this group').fill('Asha');
  await a.getByRole('button', { name: 'Create group' }).click();
  await expect(a.getByRole('heading', { name: 'E2E Goa' })).toBeVisible();
  const groupId = decodeURIComponent(new URL(a.url()).pathname.split('/').pop()!);

  // 2. A creates a viewer-free (editor) invite.
  const inv = await command(a, 'v2CreateInvite', { groupId, role: 'editor' });
  expect(inv.status).toBe(200);
  const token: string = inv.json.data.token;

  // 3. B joins. The invite link never joins by itself.
  // `/join/*` is served by the Worker's legacy page on this single host until the app domain exists (PROGRESS W4), so the SPA
  // route is reached the way a link inside the app reaches it: a client-side navigation.
  await b.goto('/sign-in');
  await b.evaluate((tk) => { history.pushState({}, '', `/join/${tk}`); dispatchEvent(new PopStateEvent('popstate')); }, token);
  await expect(b.getByRole('button', { name: 'Sign in to continue' })).toBeVisible();
  await b.getByRole('button', { name: 'Sign in to continue' }).click();
  await signIn(b, emailB, '/sign-in');
  await b.getByRole('button', { name: 'Join group' }).click();
  // A is the only person and already claimed, so there is nobody for B to pick: Join goes straight home.
  await expect(b.getByRole('link', { name: 'E2E Goa' })).toBeVisible();
  expect(new URL(b.url()).pathname).toBe('/');

  // 4-5. A adds an expense; B sees it.
  await addExpense(a, '250', 'Dinner');
  await b.goto(`/groups/${encodeURIComponent(groupId)}`);
  await tab(b, 'Expenses');
  await expect(b.getByText('Dinner', { exact: true })).toBeVisible();

  // 6-7. B edits it; A sees the update.
  await b.getByRole('button', { name: 'Edit Dinner' }).click();
  await b.getByRole('textbox', { name: 'Description', exact: true }).fill('Dinner at the beach');
  await b.getByRole('button', { name: 'Save' }).click();
  await expect(b.getByText('Saved', { exact: true })).toBeVisible();
  await a.reload();
  await tab(a, 'Expenses');
  await expect(a.getByText('Dinner at the beach', { exact: true })).toBeVisible();

  // 8-9. Both open the same expense; A saves first, so B's save is a conflict.
  await a.getByRole('button', { name: 'Edit Dinner at the beach' }).click();
  await b.reload();
  await b.getByRole('button', { name: 'Edit Dinner at the beach' }).click();
  await a.getByRole('textbox', { name: 'Description', exact: true }).fill('Beach dinner (A)');
  await a.getByRole('button', { name: 'Save' }).click();
  await expect(a.getByText('Saved', { exact: true })).toBeVisible();
  await b.getByRole('textbox', { name: 'Description', exact: true }).fill('Beach dinner (B)');
  await b.getByRole('button', { name: 'Save' }).click();
  await expect(b.getByRole('alertdialog')).toContainText('Someone else changed this expense');
  await expect(b.getByRole('alertdialog')).toContainText('Beach dinner (A)');
  await b.getByRole('button', { name: 'Use the latest' }).click();
  await expect(b.getByText('Beach dinner (A)', { exact: true })).toBeVisible();

  // 10-11. B has a half-filled add form; A revokes B. B can no longer read or write: the server says so and the page offers no controls.
  await b.getByRole('button', { name: 'Add expense', exact: true }).click();
  await b.getByRole('textbox', { name: 'Amount', exact: true }).fill('99');
  await b.getByRole('textbox', { name: 'Description', exact: true }).fill('After revoke');
  const bUid: string = (await b.evaluate(async () => (await (await fetch('/api/v1/auth/session', { credentials: 'same-origin' })).json()).data.uid));
  const revoke = await command(a, 'v2RevokeAccess', { operationId: `rev-${stamp}`, groupId, targetUid: bUid });
  expect(revoke.status).toBe(200);
  await b.reload();
  await expect(b.getByText('Your access to this group was removed.')).toBeVisible();
  await expect(b.getByRole('button', { name: 'Add expense', exact: true })).toHaveCount(0);
  const read = await b.evaluate(async ([g, uid]) => { const r = await fetch(`/api/v1/groups/${g}/changes?since=0`, { credentials: 'same-origin', headers: { 'X-Expected-Account': uid } }); return { status: r.status, body: await r.text() }; }, [groupId, bUid] as const);
  expect(read.status).toBeGreaterThanOrEqual(400);
  expect(read.body).toContain('ACCESS_REVOKED');
  // A write needs a valid body to get past validation, so the denial of a write is covered by the worker suite (revoked write rejected).

  await ctxA.close();
  await ctxB.close();
});

test('sign out, then Back does not restore the private page', async ({ page }) => {
  await signIn(page, `c-${stamp}@e2e.test`);
  await expect(page.getByRole('heading', { name: 'Your groups' })).toBeVisible();
  await page.getByLabel('Account menu').click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Stop entering expenses. Just share them.' })).toBeVisible();
  await page.goBack().catch(() => undefined);
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
});

test('payment confirmation arrives on the other browser without a reload; adding a person nobody can agree for is refused', async ({ browser }) => {
  const ctxA = await browser.newContext(); const ctxB = await browser.newContext();
  const a = await ctxA.newPage(); const b = await ctxB.newPage();
  await signIn(a, `approval-a-${stamp}@e2e.test`);
  await a.getByLabel('Group name').fill('Approval trip');
  await a.getByLabel('Your name in this group').fill('Asha');
  await a.getByRole('button', { name: 'Create group' }).click();
  await tab(a, 'People');
  await a.getByLabel('Name', { exact: true }).fill('Bala');
  await a.getByRole('button', { name: 'Add person', exact: true }).click();
  await expect(a.getByText('Bala was added.')).toBeVisible();
  const groupId = new URL(a.url()).pathname.split('/').pop()!;
  const bobId = await a.evaluate(async g => {
    const s = await (await fetch('/api/v1/auth/session')).json();
    const f = await (await fetch(`/api/v1/groups/${g}/changes?since=0`, { headers: { 'X-Expected-Account': s.data.uid } })).json();
    return f.data.items.find((i: any) => i.entityType === 'participant' && i.doc.displayName === 'Bala').doc.participantId as string;
  }, groupId);
  const invite = await command(a, 'v2CreateInvite', { groupId, role: 'editor', participantId: bobId });
  expect(invite.status).toBe(200);
  await signIn(b, `approval-b-${stamp}@e2e.test`);
  expect((await command(b, 'v2RedeemInvite', { token: invite.json.data.token })).status).toBe(200);
  await b.goto(`/groups/${groupId}`);
  await addExpense(a, '10', 'Dinner');
  await expect(b.getByRole('button', { name: 'Mark as paid: Bala pays Asha ₹5.00' })).toBeVisible({ timeout: 15000 });
  await b.getByRole('button', { name: 'Mark as paid: Bala pays Asha ₹5.00' }).click();
  await b.getByRole('button', { name: 'Record payment' }).click();
  await expect(b.getByText('Waiting for Asha to confirm. It is not recorded yet.')).toBeVisible();
  const approve = a.getByRole('button', { name: /^Approve: Confirm payment: Bala paid Asha ₹5\.00 on/ });
  await expect(approve).toBeVisible({ timeout: 15000 });
  await approve.click();
  await tab(a, 'Overview');
  await expect(a.getByText('Everyone is settled up.')).toBeVisible();
  await expect(b.getByText('Confirmed. Balances are updated.')).toBeVisible({ timeout: 15000 });
  await tab(a, 'People');
  await a.getByRole('checkbox', { name: 'Ask everyone affected before expenses are changed or deleted' }).check();
  await a.getByLabel('Name', { exact: true }).fill('Carol');
  await a.getByRole('button', { name: 'Add person', exact: true }).click();
  // Identity phase 1 item 5: nobody stands in for a person being added, so in an approval-required group the add is
  // refused (UNLINKED_CONSENT_REQUIRED) instead of going for approval, and Carol is not added.
  await expect(a.getByText("Someone this affects hasn't joined the group, and nobody can agree for them. Invite them to join first.")).toBeVisible();
  await expect(a.getByRole('listitem').filter({ hasText: 'Carol' })).toHaveCount(0);
  await ctxA.close(); await ctxB.close();
});
