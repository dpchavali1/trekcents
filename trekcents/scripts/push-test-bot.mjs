// Throwaway staging bot for device push tests (identity item 10). State in $TMPDIR/monisplit-pushbot.json.
// Join the printed code on the phone while `approve` runs; `expense` creates then edits one (creates never push).
// node scripts/push-test-bot.mjs setup            -> register bot, create group, print bound invite
// node scripts/push-test-bot.mjs approve          -> poll and approve the phone's claim
// node scripts/push-test-bot.mjs expense <desc> phone -> bot adds and edits an expense paid by the phone (pushes it)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
const API = 'https://staging.monisplit.com';
const F = join(tmpdir(), 'monisplit-pushbot.json');
const st = existsSync(F) ? JSON.parse(readFileSync(F, 'utf8')) : {};
const save = () => writeFileSync(F, JSON.stringify(st, null, 1));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const id = () => randomBytes(6).toString('hex');

async function raw(path, body, auth = true) {
  for (let i = 0; i < 3; i++) {
    const res = await fetch(API + path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${st.token}` } : {}) } });
    const j = await res.json().catch(() => ({}));
    if (res.ok) return j.data;
    if (res.status === 401 && auth) { st.token = (await raw('/v1/auth/refresh', { uid: st.uid, deviceSecret: st.secret }, false)).accessToken; save(); continue; }
    throw new Error(`${path} HTTP ${res.status}: ${JSON.stringify(j.error)}`);
  }
}
const call = (n, b) => raw(`/v1/call/${n}`, b);
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

const cmd = process.argv[2];
if (cmd === 'setup') {
  const d = await raw('/v1/auth/register', {}, false);
  Object.assign(st, { uid: d.uid, secret: d.deviceSecret, token: d.accessToken, run: `pb${id()}` });
  st.gid = `qa-${st.run}`; st.bot = `${st.run}-bot`; st.phone = `${st.run}-phone`;
  await call('v2CreateGroup', { operationId: `${st.run}-create`, groupId: st.gid, name: `Push test ${today}`, groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: today,
    participants: [{ participantId: st.bot, displayName: 'Push Bot' }, { participantId: st.phone, displayName: 'Me (push)' }], creatorParticipantId: st.bot });
  const inv = await call('v2CreateInvite', { groupId: st.gid, role: 'editor', ttlHours: 24, maxUses: 1, participantId: st.phone });
  save();
  console.log(`group ${st.gid}\nlink ${API}/join/${inv.token}\ncode ${inv.token}`);
} else if (cmd === 'approve') {
  for (let i = 0; i < 60; i++) {
    const { members } = await call('v2ListMembers', { groupId: st.gid });
    const c = members.find((m) => m.uid !== st.uid && m.pendingParticipantId && !m.pendingProposedBy);
    if (c) { await call('v2ResolveClaim', { operationId: `${st.run}-approve-${c.uid}`, groupId: st.gid, targetUid: c.uid, approve: true }); st.phoneUid = c.uid; save(); console.log('approved', c.uid); break; }
    await sleep(5000);
  }
} else if (cmd === 'expense') {
  const e = `${st.run}-e${id()}`;
  const expense = {
    expenseId: e, description: process.argv[3] ?? 'Push test', expenseDate: today, payerParticipantId: process.argv[4] === 'phone' ? st.phone : st.bot, splitMode: 'AUTO_ELIGIBLE',
    originalCurrencyCode: 'INR', originalAmountMinor: 10000, originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY',
    rateEnteredAt: Date.now(), convertedGroupAmountMinor: 10000, categoryId: 'other', categorySource: 'USER' };
  const r = await call('v2CreateExpense', { operationId: e, groupId: st.gid, expense });
  console.log('added', e);
  // Creates don't push; an edit by someone else notifies the payer.
  await call('v2UpdateExpense', { operationId: `${e}-u`, groupId: st.gid, expectedRevision: r.revision, expense: { ...expense, description: `${expense.description} (edited)` } });
  console.log('edited', e);
} else console.log('setup | approve | expense <desc>');
