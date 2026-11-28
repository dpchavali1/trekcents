// Guest links: the owner creates, a public read-only page serves the group report, revoke/expiry/flag turn it off.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { createExpense } from '../src/expenses';
import { repaymentFields } from '../../src/domain/repayment';
import { createGuestLink, guestPage, listGuestLinks, revokeGuestLink } from '../src/guestLinks';

let n = Math.floor(Math.random() * 1e7);
interface User { uid: string; token: string; ip: string }
async function user(): Promise<User> {
  const ip = `10.${(++n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
  const r = await SELF.fetch('https://api.test/v1/auth/register', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: '{}' });
  const d = ((await r.json()) as any).data;
  return { uid: d.uid, token: d.accessToken, ip };
}
async function call(u: User, name: string, body: unknown) {
  const r = await SELF.fetch(`https://api.test/v1/call/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip }, body: JSON.stringify(body) });
  const json = (await r.json()) as any;
  return { status: r.status, data: json.data, code: json.error?.details?.code as string | undefined };
}
const op = () => `op-${++n}`;
const page = (token: string) => SELF.fetch(`https://api.test/g/${token}`, { headers: { 'CF-Connecting-IP': `192.0.2.${(++n % 250) + 1}` } });

const on = { ...env, FEATURES_ON: 'guestLinks' };
const NOW = 1_800_000_000_000;
async function trip() {
  const alice = await user(); const g = `gl-${++n}`;
  await call(alice, 'v2CreateGroup', { operationId: op(), groupId: g, name: 'Goa <b>trip</b>', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01',
    participants: [{ participantId: 'pA', displayName: 'Asha' }, { participantId: 'pB', displayName: 'Bo & Co' }], creatorParticipantId: 'pA' });
  await createExpense(on, alice.uid, { operationId: op(), groupId: g,
    expense: { expenseId: 'r1', ...repaymentFields({ from: 'pB', to: 'pA', amountMinor: 4250, currencyCode: 'INR', date: '2026-11-02', note: 'Repayment', now: 5 }) } }, 30);
  return { alice, g };
}
// Editors could make links before the owner-only rule (11-12); such rows still exist, so tests make them directly.
async function legacyEditorLink(owner: User, editor: User, g: string) {
  const link = await createGuestLink(on, owner.uid, { groupId: g }, NOW);
  await env.DB.prepare('UPDATE guest_links SET created_by = ? WHERE link_id = ?').bind(editor.uid, link.linkId).run();
  return link;
}

describe('guest links', () => {
  it('are off unless the flag names guestLinks', async () => {
    const { alice, g } = await trip();
    expect((await call(alice, 'v2CreateGuestLink', { groupId: g })).code).toBe('INVALID_ARGUMENT');
    expect((await page('AbCdEfGhIjKlMnOpQrStUv')).status).toBe(404);
  });

  it('are escaped, uncached, unindexed and script-free, and never show repayment notes or the token store', async () => {
    const { alice, g } = await trip();
    const link = await createGuestLink(on, alice.uid, { groupId: g }, NOW);
    expect(link.token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const stored = await env.DB.prepare('SELECT token_hash FROM guest_links WHERE link_id = ?').bind(link.linkId).first<{ token_hash: string }>();
    expect(stored!.token_hash).not.toContain(link.token);
    const r = await guestPage(on, link.token, NOW + 1000, '198.51.100.1');
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('x-robots-tag')).toBe('noindex');
    expect(r.headers.get('content-security-policy')).not.toContain('script');
    const html = await r.text();
    expect(html).toContain('Goa &lt;b&gt;trip&lt;/b&gt;');
    expect(html).not.toContain('<b>trip</b>');
    expect(html).toContain('Bo &amp; Co');
    expect(html).toContain('42.50');
    expect(html).not.toContain('Repayment');
  });

  // Feedback 11-17: without the payment, "Paid · Share · Owes" didn't add up for whoever got the link.
  it('show recorded payments on each person and in a Payments list, without their notes', async () => {
    const { alice, g } = await trip(); // Bo & Co paid Asha ₹42.50
    await createExpense(on, alice.uid, { operationId: op(), groupId: g, expense: { expenseId: 'x1', originalCurrencyCode: 'INR', originalCurrencyExponent: 2,
      rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1, categorySource: 'AUTO', expenseDate: '2026-11-01', description: 'Hotel',
      payerParticipantId: 'pA', splitMode: 'AUTO_ELIGIBLE', originalAmountMinor: 20000, convertedGroupAmountMinor: 20000, categoryId: 'stay' } }, 40);
    const link = await createGuestLink(on, alice.uid, { groupId: g }, NOW);
    const html = await (await guestPage(on, link.token, NOW + 1000, '198.51.100.4')).text();
    // Bo: paid 0 − share 100 + sent 42.50 = owes 57.50. Asha: paid 200 − share 100 − received 42.50 = gets back 57.50.
    expect(html).toContain('<th scope="col">Payments</th>');
    expect(html).toMatch(/Bo &amp; Co<\/a><\/th><td data-label="Paid">₹0\.00<\/td><td data-label="Share">₹100\.00<\/td><td class="pay">Payments sent ₹42\.50<\/td><td class="bal"><b class="bad">Owes ₹57\.50<\/b>/);
    expect(html).toMatch(/Asha<\/a><\/th><td data-label="Paid">₹200\.00<\/td><td data-label="Share">₹100\.00<\/td><td class="pay">Payments received ₹42\.50<\/td><td class="bal"><b class="good">Gets back ₹57\.50<\/b>/);
    expect(html).toContain('id="payments"');
    expect(html).toContain('href="#payments"');
    expect(html).toMatch(/Bo &amp; Co<\/a> paid <a href="#p-\d">Asha<\/a><small>2026-11-02<\/small><\/span><b>₹42\.50<\/b>/);
    expect(html).toContain('Payments between members. They are already counted in each balance.');
    expect(html).not.toContain('Repayment'); // the payment's note stays private
    const hi = await (await guestPage(on, link.token, NOW + 1000, '198.51.100.4', 'hi')).text();
    expect(hi).toContain('भेजे गए भुगतान ₹42.50');
  });

  it('leave out the Payments column and list when nobody has paid anyone back', async () => {
    const alice = await user(); const g = `gl-${++n}`;
    await call(alice, 'v2CreateGroup', { operationId: op(), groupId: g, name: 'Plain', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01',
      participants: [{ participantId: 'pA', displayName: 'Asha' }], creatorParticipantId: 'pA' });
    const link = await createGuestLink(on, alice.uid, { groupId: g }, NOW);
    const html = await (await guestPage(on, link.token, NOW + 1000, '198.51.100.5')).text();
    expect(html).not.toContain('Payments');
    expect(html).not.toContain('id="payments"');
  });

  it('serve the group report: partial splits, per-person detail, category labels, no script', async () => {
    const alice = await user(); const g = `gl-${++n}`;
    await call(alice, 'v2CreateGroup', { operationId: op(), groupId: g, name: 'Bapatla', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-10-24',
      participants: [{ participantId: 'pA', displayName: 'Asha' }, { participantId: 'pB', displayName: 'Bo' }, { participantId: 'pC', displayName: 'Chitra' }], creatorParticipantId: 'pA' });
    await env.DB.prepare("INSERT INTO categories (group_id, category_id, label, label_norm, doc_json, revision, updated_at, updated_by) VALUES (?, 'boat', 'Boat & <ride>', 'boat ride', '{}', 1, 1, ?)")
      .bind(g, alice.uid).run();
    const exp = (more: object) => ({ originalCurrencyCode: 'INR', originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1,
      categorySource: 'AUTO', expenseDate: '2026-10-25', ...more });
    await createExpense(on, alice.uid, { operationId: op(), groupId: g, expense: exp({ expenseId: 'e1', description: 'Toddy <script>alert(1)</script>', payerParticipantId: 'pB',
      splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['pA', 'pB'], originalAmountMinor: 30000, convertedGroupAmountMinor: 30000, categoryId: 'food' }) }, 10);
    await createExpense(on, alice.uid, { operationId: op(), groupId: g, expense: exp({ expenseId: 'e2', description: 'Boat', payerParticipantId: 'pA',
      splitMode: 'AUTO_ELIGIBLE', originalAmountMinor: 90000, convertedGroupAmountMinor: 90000, categoryId: 'boat', expenseDate: '2026-10-26' }) }, 20);
    const link = await createGuestLink(on, alice.uid, { groupId: g }, NOW);
    const r = await guestPage(on, link.token, NOW + 1000, '198.51.100.3');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-security-policy')).toBe("default-src 'none'; style-src 'unsafe-inline'; img-src data:");
    expect(r.headers.get('content-language')).toBe('en');
    const html = await r.text();
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<title>Bapatla · Group report · MoniSplit</title>');
    expect(html).toContain('rel="icon" type="image/svg+xml" href="data:image/svg+xml,');
    expect(html).toContain('<span>MoniSplit</span>'); // the wordmark
    expect(html).toContain('--accent: #1330D4'); // brand blue, not the old green palette
    expect(html).not.toContain('#1f6f5c');
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain('Toddy &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('1,200.00'); // total
    expect(html).toContain('Not charged: Chitra');
    expect(html).toContain('2 people');
    expect(html).toContain('Everything else (1 expense) was split equally among everyone.');
    expect(html).toContain('Food &amp; drinks'); // built-in label
    expect(html).toContain('Boat &amp; &lt;ride&gt;'); // the group's own label, escaped
    // A statement, not an instruction: the page can't pay anyone.
    expect(html).toContain('Owes ₹300.00'); // Chitra: share of the boat only
    expect(html).not.toMatch(/>Pay ₹/);
    expect(html).toMatch(/Gets back ₹/);
    for (const id of ['summary', 'people', 'charts', 'expenses', 'p-0', 'e-0', 'e-1', 'f-all', 'f-1']) expect(html).toContain(`id="${id}"`);
    expect(html).toMatch(/#f-0:checked ~ \.ex > li:not\(\.k0\)/);

    // The viewer's language: Hindi and Telugu from Accept-Language, names and amounts as typed.
    const hi = await guestPage(on, link.token, NOW + 1000, '198.51.100.3', 'hi-IN,hi;q=0.9,en;q=0.8');
    expect(hi.headers.get('content-language')).toBe('hi');
    const hiHtml = await hi.text();
    expect(hiHtml).toContain('<html lang="hi">');
    expect(hiHtml).toContain('<title>Bapatla · समूह रिपोर्ट · MoniSplit</title>');
    expect(hiHtml).toContain('₹300.00 देने हैं'); // "Owes ₹300.00"
    expect(hiHtml).toContain('इनसे नहीं लिया गया: Chitra'); // "Not charged: Chitra"
    expect(hiHtml).toContain('Boat &amp; &lt;ride&gt;'); // the group's own label stays as typed
    expect(hiHtml).not.toContain('Who pays whom');
    const te = await (await guestPage(on, link.token, NOW + 1000, '198.51.100.3', 'te')).text();
    expect(te).toContain('<html lang="te">');
    expect(te).toContain('₹300.00 చెల్లించాలి');
    expect(te).toContain('సారాంశం'); // "Summary"
    const fr = await guestPage(on, link.token, NOW + 1000, '198.51.100.3', 'fr-FR,fr;q=0.9');
    expect(fr.headers.get('content-language')).toBe('en');
  });

  it('last at most 30 days, as the privacy policy promises', async () => {
    const { alice, g } = await trip();
    await expect(createGuestLink(on, alice.uid, { groupId: g, ttlDays: 31 }, NOW)).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(createGuestLink(on, alice.uid, { groupId: g, ttlDays: 90 }, NOW)).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    const link = await createGuestLink(on, alice.uid, { groupId: g, ttlDays: 30 }, NOW);
    expect(link.expiresAt).toBe(NOW + 30 * 86_400_000);
    expect((await guestPage(on, link.token, NOW + 30 * 86_400_000, '198.51.100.3')).status).toBe(404);
  });

  it('look the same as "not found" when unknown, malformed, expired or revoked', async () => {
    const { alice, g } = await trip();
    const link = await createGuestLink(on, alice.uid, { groupId: g, ttlDays: 1 }, NOW);
    const status = async (t: string, at: number) => (await guestPage(on, t, at, '198.51.100.2')).status;
    expect(await status(link.token, NOW + 1000)).toBe(200);
    expect(await status(link.token, NOW + 2 * 86_400_000)).toBe(404);
    expect(await status('AbCdEfGhIjKlMnOpQrStUv', NOW)).toBe(404);
    expect(await status('short', NOW)).toBe(404);
    const second = await createGuestLink(on, alice.uid, { groupId: g }, NOW);
    expect(await status(second.token, NOW + 1000)).toBe(200);
    await revokeGuestLink(on, alice.uid, { groupId: g, linkId: second.linkId }, NOW + 2000);
    expect(await status(second.token, NOW + 3000)).toBe(404);
    await revokeGuestLink(on, alice.uid, { groupId: g, linkId: second.linkId }, NOW + 4000); // idempotent
  });

  it('list without tokens, cap the active links, and refuse a non-member', async () => {
    const { alice, g } = await trip();
    for (let i = 0; i < 5; i++) await createGuestLink(on, alice.uid, { groupId: g }, NOW);
    const listed = await listGuestLinks(on, alice.uid, { groupId: g }, NOW);
    expect(listed).toHaveLength(5);
    expect(JSON.stringify(listed)).not.toMatch(/token/i);
    await expect(createGuestLink(on, alice.uid, { groupId: g }, NOW)).rejects.toBeTruthy();
    const stranger = await user();
    await expect(createGuestLink(on, stranger.uid, { groupId: g }, NOW)).rejects.toBeTruthy();
  });

  it('say LIMIT_REACHED at the cap; a departed member\'s links are revoked, stop counting, and stay dead on rejoin', async () => {
    const { alice, g } = await trip();
    const bob = await user();
    const invite = async () => (await call(alice, 'v2CreateInvite', { groupId: g, role: 'editor' })).data.token as string;
    expect((await call(bob, 'v2RedeemInvite', { token: await invite() })).status).toBe(200);
    const bobs = [];
    for (let i = 0; i < 3; i++) bobs.push(await legacyEditorLink(alice, bob, g));
    for (let i = 0; i < 2; i++) await createGuestLink(on, alice.uid, { groupId: g }, NOW);
    await expect(createGuestLink(on, alice.uid, { groupId: g }, NOW)).rejects.toMatchObject({ code: 'LIMIT_REACHED' });

    expect((await call(alice, 'v2RevokeAccess', { operationId: op(), groupId: g, targetUid: bob.uid })).status).toBe(200);
    const listed = await listGuestLinks(on, alice.uid, { groupId: g }, NOW);
    expect(listed.filter((l) => !l.mine).every((l) => l.revokedAt != null)).toBe(true);
    await createGuestLink(on, alice.uid, { groupId: g }, NOW); // Bob's three no longer count

    expect((await call(bob, 'v2RedeemInvite', { token: await invite() })).status).toBe(200);
    expect((await guestPage(on, bobs[0]!.token, NOW + 1000, '198.51.100.9')).status).toBe(404);
  });

  it('are made by the owner only; an editor still lists and revokes their own older link', async () => {
    const { alice, g } = await trip();
    const bob = await user();
    const token = (await call(alice, 'v2CreateInvite', { groupId: g, role: 'editor' })).data.token as string;
    expect((await call(bob, 'v2RedeemInvite', { token })).status).toBe(200);
    await expect(createGuestLink(on, bob.uid, { groupId: g }, NOW)).rejects.toMatchObject({ code: 'ROLE_FORBIDDEN' });
    expect(await listGuestLinks(on, bob.uid, { groupId: g }, NOW)).toHaveLength(0);

    const old = await legacyEditorLink(alice, bob, g);
    expect((await guestPage(on, old.token, NOW + 1000, '198.51.100.10')).status).toBe(200);
    expect((await listGuestLinks(on, bob.uid, { groupId: g }, NOW)).map((l) => l.linkId)).toEqual([old.linkId]);
    await revokeGuestLink(on, bob.uid, { groupId: g, linkId: old.linkId }, NOW + 2000);
    expect((await guestPage(on, old.token, NOW + 3000, '198.51.100.11')).status).toBe(404);
  });

  it('leave links made by a member who departed earlier out of the count', async () => {
    const { alice, g } = await trip();
    for (let i = 0; i < 5; i++) await createGuestLink(on, alice.uid, { groupId: g }, NOW);
    // Rows left from before departures revoked links: the creator has no access, the link itself is not revoked.
    await env.DB.prepare("UPDATE guest_links SET created_by = 'gone-uid' WHERE group_id = ? AND link_id IN (SELECT link_id FROM guest_links WHERE group_id = ? LIMIT 2)").bind(g, g).run();
    await createGuestLink(on, alice.uid, { groupId: g }, NOW);
    await createGuestLink(on, alice.uid, { groupId: g }, NOW);
    await expect(createGuestLink(on, alice.uid, { groupId: g }, NOW)).rejects.toMatchObject({ code: 'LIMIT_REACHED' });
  });

  it('rate limit the public page per address', async () => {
    const r = await guestPage(on, 'AbCdEfGhIjKlMnOpQrStUv', NOW, '203.0.113.9');
    expect(r.status).toBe(404);
    let last = 404;
    for (let i = 0; i < 125; i++) last = (await guestPage(on, 'AbCdEfGhIjKlMnOpQrStUv', NOW, '203.0.113.9')).status;
    expect(last).toBe(429);
  });
});
