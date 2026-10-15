/// <reference types="node" />
// Creates a LIVE group full of scenario data on a MoniSplit API, for manual validation on a phone after each app update.
// See docs/QA_SEED_GROUP.md. Run: npm run seed:test-group -- [options]   (--help lists them)
//
// A throwaway "QA Bot" account owns the group and posts every command through the same /v1/call endpoints the app uses.
// The group is made joinable with an invite bound to the phone's person ("Me (phone)"). Nothing existing is touched.
import { createHash, randomBytes } from 'node:crypto';
import { formatMoney } from '../src/domain/money';
import {
  buildPlans, expectedBalances, personId, replay, type Feature, type Plan, type Step,
} from './seedScenarios';

const STAGING = 'https://staging.monisplit.com';
const PRODUCTION = 'https://monisplit.com';
const PRODUCTION_HOSTS = new Set(['monisplit.com', 'www.monisplit.com']);

// A 1x1 JPEG. The Worker checks size, the JPEG magic bytes and the sha256, nothing else.
const TINY_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64',
);

class SeedError extends Error {}

interface Args {
  api: string; prod: boolean; yes: boolean; extra: ('jpy' | 'approval')[]; phoneName?: string; unbound: boolean;
  inviteHours: number; waitMinutes: number; dryRun: boolean; delayMs: number; help: boolean;
}

const HELP = `Usage: npm run seed:test-group -- [options]

  --api URL            API base (default ${STAGING})
  --prod --yes-i-know  Target production (${PRODUCTION}). Both flags are required.
  --extra-groups LIST  Comma list of: jpy, approval, all. Each adds a separate group.
  --phone-name NAME    Name of the person your phone becomes (default "Me (phone)").
  --unbound-invite     Make a plain editor invite (you pick "This is me" in the app) instead of one bound to that person.
  --invite-hours N     Invite lifetime, 1-168 (1-720 with --unbound-invite; default 168).
  --wait-minutes N     Stay running this long to approve your phone's claim as the group owner (default 15; 0 = don't wait).
                       Joining only asks to be that person; nobody else can approve it once the script exits.
  --delay-ms N         Pause between calls (default 150).
  --dry-run            Print the plan and expected balances; no network.
  --help
`;

function parseArgs(argv: string[]): Args {
  const a: Args = { api: STAGING, prod: false, yes: false, extra: [], unbound: false, inviteHours: 168, waitMinutes: 15, dryRun: false, delayMs: 150, help: false };
  const value = (i: number, flag: string) => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new SeedError(`${flag} needs a value.`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const f = argv[i];
    if (f === '--help' || f === '-h') a.help = true;
    else if (f === '--prod') a.prod = true;
    else if (f === '--yes-i-know') a.yes = true;
    else if (f === '--dry-run') a.dryRun = true;
    else if (f === '--unbound-invite') a.unbound = true;
    else if (f === '--api') a.api = value(i++, f).replace(/\/+$/, '');
    else if (f === '--phone-name') a.phoneName = value(i++, f);
    else if (f === '--invite-hours') a.inviteHours = Number(value(i++, f));
    else if (f === '--wait-minutes') a.waitMinutes = Number(value(i++, f));
    else if (f === '--delay-ms') a.delayMs = Number(value(i++, f));
    else if (f === '--extra-groups') {
      for (const g of value(i++, f).split(',').map((s) => s.trim()).filter(Boolean)) {
        if (g === 'all') a.extra.push('jpy', 'approval');
        else if (g === 'jpy' || g === 'approval') a.extra.push(g);
        else throw new SeedError(`Unknown extra group "${g}" (use jpy, approval or all).`);
      }
    } else throw new SeedError(`Unknown option ${f}. Try --help.`);
  }
  a.extra = [...new Set(a.extra)];
  // The server caps an invite for one person at 7 days.
  const maxHours = a.unbound ? 720 : 168;
  if (!Number.isInteger(a.inviteHours) || a.inviteHours < 1 || a.inviteHours > maxHours) throw new SeedError(`--invite-hours must be 1-${maxHours}.`);
  if (!Number.isInteger(a.waitMinutes) || a.waitMinutes < 0) throw new SeedError('--wait-minutes must be 0 or more.');
  if (!Number.isInteger(a.delayMs) || a.delayMs < 0) throw new SeedError('--delay-ms must be 0 or more.');
  return a;
}

function resolveTarget(a: Args): string {
  if (a.prod) a.api = PRODUCTION;
  let host: string;
  try { host = new URL(a.api).host; } catch { throw new SeedError(`--api is not a URL: ${a.api}`); }
  const isProd = a.prod || PRODUCTION_HOSTS.has(host);
  if (isProd && !(a.prod && a.yes)) {
    throw new SeedError(`Refusing to seed production (${host}). Pass both --prod and --yes-i-know if you really mean it.`);
  }
  return a.api;
}

// ---- HTTP ---------------------------------------------------------------------------------------------------------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class ApiError extends Error {
  constructor(readonly httpStatus: number, readonly status: string, readonly code: string | undefined, message: string) {
    super(message);
  }
}

class Account {
  private token = '';
  private uid = '';
  private secret = '';
  constructor(private readonly base: string, readonly label: string, private readonly delayMs: number) {}
  get accountId() { return this.uid; }

  async register() {
    const d = await this.raw<{ uid: string; deviceSecret: string; accessToken: string }>('POST', '/v1/auth/register', {}, false);
    this.uid = d.uid; this.secret = d.deviceSecret; this.token = d.accessToken;
  }

  call<T = unknown>(name: string, body: unknown): Promise<T> { return this.raw<T>('POST', `/v1/call/${name}`, body, true); }

  // Retries network errors, 5xx and 429 with backoff; the same operationId makes a retried command harmless.
  private async raw<T>(method: string, path: string, body: unknown, auth: boolean): Promise<T> {
    const waits = [800, 2000, 5000, 12000];
    for (let attempt = 0; ; attempt++) {
      await sleep(this.delayMs);
      let res: Response | undefined;
      try {
        res = await fetch(this.base + path, {
          method, body: JSON.stringify(body),
          headers: { 'content-type': 'application/json', ...(auth && this.token ? { authorization: `Bearer ${this.token}` } : {}) },
        });
      } catch (e) {
        if (attempt >= waits.length) throw new SeedError(`Network error calling ${path}: ${(e as Error).message}`);
        await sleep(waits[attempt]);
        continue;
      }
      const json = (await res.json().catch(() => ({}))) as { data?: T; error?: { status?: string; message?: string; details?: { code?: string } } };
      if (res.ok) return json.data as T;
      const err = new ApiError(res.status, json.error?.status ?? 'unknown', json.error?.details?.code, json.error?.message ?? `HTTP ${res.status}`);
      if (res.status === 401 && auth && this.uid && attempt < 2) { await this.refresh(); continue; }
      if ((res.status === 429 || res.status >= 500) && attempt < waits.length) { await sleep(waits[attempt] * (res.status === 429 ? 2 : 1)); continue; }
      throw err;
    }
  }

  private async refresh() {
    const d = await this.raw<{ accessToken: string }>('POST', '/v1/auth/refresh', { uid: this.uid, deviceSecret: this.secret }, false);
    this.token = d.accessToken;
  }

  async putReceipt(url: string, headers: Record<string, string>) {
    const res = await fetch(url, { method: 'PUT', headers, body: TINY_JPEG });
    if (!res.ok) throw new ApiError(res.status, 'upload', undefined, `Receipt upload failed (HTTP ${res.status}).`);
  }
}

// ---- run ----------------------------------------------------------------------------------------------------------

interface Report { created: string[]; skipped: { scenario: string; reason: string }[]; invites: { group: string; groupId: string; token: string; link: string }[] }

const describe = (e: unknown) => (e instanceof ApiError ? `${e.status}${e.code ? `/${e.code}` : ''}: ${e.message}` : (e as Error).message);
const opId = (plan: Plan, step: Step, n = '') => `${plan.runId}-${plan.key}-${step.id}${n}`;

async function runPlan(plan: Plan, api: string, seed: Account, args: Args, report: Report, off: Set<string>, unavailable: Map<Feature, string>) {
  const gid = plan.groupId;
  const created = (what: string) => report.created.push(`${plan.name}: ${what}`);
  const skip = (scenario: string, reason: string) => report.skipped.push({ scenario: `${plan.name}: ${scenario}`, reason });
  const skippedIds = new Set<string>();
  const P = (k: string) => personId(plan.runId, k);

  const initial = plan.people.filter((p) => !p.lateFrom);
  await seed.call('v2CreateGroup', {
    operationId: `${plan.runId}-${plan.key}-create`, groupId: gid, name: plan.name, description: plan.description,
    groupCurrencyCode: plan.currency, accountingTimeZone: plan.timeZone, accountingStartDate: plan.startDate,
    participants: initial.map((p) => ({ participantId: P(p.key), displayName: p.name })), creatorParticipantId: P(plan.ownerKey),
  });
  created(`group (${plan.currency}, ${initial.length} people)`);
  console.log(`  group created: ${plan.name}`);

  // A second throwaway account takes over one person, which is what lets a settlement request have a recipient.
  let secondOk = false;
  if (plan.secondKey) {
    try {
      const second = new Account(api, 'second', args.delayMs);
      await second.register();
      const inv = await seed.call<{ token: string }>('v2CreateInvite', { groupId: gid, role: 'editor', maxUses: 1, ttlHours: 24, participantId: P(plan.secondKey) });
      await second.call('v2RedeemInvite', { token: inv.token });
      // Redeeming only asks to be that person; the owner approves the account.
      await seed.call('v2ResolveClaim', { operationId: `${plan.runId}-${plan.key}-second`, groupId: gid, targetUid: second.accountId, approve: true });
      secondOk = true;
      created(`second account linked to ${plan.people.find((p) => p.key === plan.secondKey)!.name}`);
    } catch (e) {
      skip('Second account (needed for the settlement request)', describe(e));
    }
  }

  const revisions = new Map<string, number>();
  const ownerLeft = new Set<string>();
  for (const step of plan.steps) {
    const label = step.scenario;
    const dependsOn = step.t === 'update' ? step.fields.expenseId : step.t === 'delete' || step.t === 'receipt' ? step.expenseId : undefined;
    if (dependsOn && !revisions.has(dependsOn)) { skippedIds.add(step.id); skip(label, 'the expense it changes was not created'); continue; }
    if (step.feature && (off.has(step.feature) || unavailable.has(step.feature))) {
      skippedIds.add(step.id); skip(label, unavailable.get(step.feature) ?? `${step.feature} is switched off on the target`); continue;
    }
    if (step.t === 'settlementRequest' && !secondOk) { skippedIds.add(step.id); skip(label, 'no second account to receive it'); continue; }
    try {
      switch (step.t) {
        case 'addPerson':
          await seed.call('v2AddParticipant', {
            operationId: opId(plan, step), groupId: gid, participantId: P(step.personKey),
            displayName: plan.people.find((p) => p.key === step.personKey)!.name, joiningPolicy: 'PROSPECTIVE', effectiveFromDate: step.effectiveFrom,
          });
          revisions.set(P(step.personKey), 1);
          break;
        case 'leave': {
          const r = await seed.call<{ revision: number }>('v2UpdateParticipant', {
            operationId: opId(plan, step), groupId: gid, participantId: P(step.personKey), expectedRevision: revisions.get(P(step.personKey)) ?? 1, isActive: false,
          });
          revisions.set(P(step.personKey), r.revision);
          ownerLeft.add(step.personKey);
          break;
        }
        case 'expense': {
          const r = await seed.call<{ revision: number }>('v2CreateExpense', { operationId: opId(plan, step), groupId: gid, expense: step.fields });
          revisions.set(step.fields.expenseId, r.revision);
          break;
        }
        case 'update': {
          const r = await seed.call<{ revision: number }>('v2UpdateExpense', {
            operationId: opId(plan, step), groupId: gid, expectedRevision: revisions.get(step.fields.expenseId), expense: step.fields,
          });
          revisions.set(step.fields.expenseId, r.revision);
          break;
        }
        case 'delete':
          await seed.call('v2DeleteExpense', { operationId: opId(plan, step), groupId: gid, expenseId: step.expenseId, expectedRevision: revisions.get(step.expenseId) });
          break;
        case 'recurring':
          await seed.call('v2CreateRecurring', { operationId: opId(plan, step), groupId: gid, recurring: step.fields });
          break;
        case 'settlementRequest':
          await seed.call('v2CreateSettlementRequest', {
            operationId: step.requestId, groupId: gid, fromParticipantId: P(step.fromKey), toParticipantId: P(step.toKey),
            amountMinor: step.amountMinor, currencyCode: plan.currency,
          });
          break;
        case 'approval':
          await seed.call('v2SetApprovalRequired', { groupId: gid, enabled: step.enabled });
          break;
        case 'receipt': {
          const sha256 = createHash('sha256').update(TINY_JPEG).digest('hex');
          const r = await seed.call<{ status: string; target?: { url: string; headers: Record<string, string> } }>('v2IssueReceiptUpload', {
            groupId: gid, expenseId: step.expenseId, receiptId: step.receiptId, sha256, byteSize: TINY_JPEG.length,
          });
          if (r.status === 'UPLOAD' && r.target) await seed.putReceipt(r.target.url, r.target.headers);
          break;
        }
      }
      created(label);
      console.log(`  ok   ${label}`);
    } catch (e) {
      // A server that refuses a flagged step is a skip, not a failure; anything else stops the run.
      if (step.feature && e instanceof ApiError && e.status === 'invalid-argument') {
        unavailable.set(step.feature, `server did not accept ${step.feature} (${e.message})`);
        skippedIds.add(step.id); skip(label, unavailable.get(step.feature)!);
        console.log(`  skip ${label}: ${describe(e)}`);
        continue;
      }
      if (step.t === 'receipt') {
        skip(label, `photo not attached (${describe(e)})`);
        console.log(`  skip ${label}: ${describe(e)}`);
        continue;
      }
      throw new SeedError(`Step "${label}" (${step.id}) failed in ${plan.name}: ${describe(e)}`);
    }
  }

  // The invite goes last so its lifetime starts when the data is ready.
  const inv = await seed.call<{ token: string }>('v2CreateInvite', {
    groupId: gid, role: 'editor', ttlHours: args.inviteHours,
    ...(args.unbound ? { maxUses: 5 } : { maxUses: 1, participantId: P(plan.phoneKey) }),
  });
  report.invites.push({ group: plan.name, groupId: gid, token: inv.token, link: `${api}/join/${inv.token}` });
  printBalances(plan, skippedIds);
}

function printBalances(plan: Plan, skipped: ReadonlySet<string>) {
  const b = expectedBalances(plan, skipped);
  const f = (n: number) => formatMoney(n, plan.currency);
  const w = Math.max(6, ...b.rows.map((r) => [...r.name].length));
  console.log(`\nExpected balances - ${plan.name} (${plan.currency}; positive = should receive). Total spent ${f(b.totalMinor)}.`);
  console.log(`  ${'Person'.padEnd(w)}  ${'Paid'.padStart(16)}  ${'Share'.padStart(16)}  ${'Repaid'.padStart(14)}  ${'Balance'.padStart(16)}`);
  for (const r of b.rows) {
    console.log(`  ${r.name.padEnd(w)}  ${f(r.paidMinor).padStart(16)}  ${f(r.shareMinor).padStart(16)}  ${f(r.settledMinor).padStart(14)}  ${f(r.balanceMinor).padStart(16)}`);
  }
  console.log('  Suggested payments:');
  for (const t of b.transfers) console.log(`    ${t.fromName} pays ${t.toName} ${f(t.amountMinor)}`);
  if (!b.transfers.length) console.log('    none');
  if (b.problems.length) console.log(`  WARNING plan problems: ${b.problems.join('; ')}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(HELP); return; }
  const api = resolveTarget(args);

  const now = Date.now();
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const runId = `s${now.toString(36).slice(-5)}${randomBytes(1).toString('hex')}`;
  const plans = buildPlans({ runId, now, stamp, extraGroups: args.extra, phoneName: args.phoneName });
  const bad = plans.flatMap((p) => replay(p).problems.map((m) => `${p.key}/${m}`));
  if (bad.length) throw new SeedError(`The scenario plan is invalid (a bug in the script): ${bad.join('; ')}`);

  console.log(`Target:  ${api}${api === PRODUCTION ? '  (PRODUCTION)' : ''}`);
  for (const p of plans) console.log(`Group:   ${p.name}  (${p.steps.length} steps)`);
  if (args.dryRun) {
    console.log('\nDry run: nothing sent.');
    for (const p of plans) printBalances(p, new Set());
    return;
  }

  const report: Report = { created: [], skipped: [], invites: [] };
  const off = new Set<string>();
  const unavailable = new Map<Feature, string>();
  let seed: Account;
  try {
    try {
      const cfg = await fetch(`${api}/v1/config`).then((r) => r.json() as Promise<{ data?: { featuresOff?: string[] } }>);
      for (const n of cfg.data?.featuresOff ?? []) off.add(n);
    } catch (e) { throw new SeedError(`Cannot reach ${api}/v1/config: ${(e as Error).message}`); }

    seed = new Account(api, 'seed', args.delayMs);
    await seed.register();
    console.log('\nRegistered throwaway QA Bot account.');
    for (const plan of plans) {
      console.log(`\nSeeding ${plan.name}`);
      await runPlan(plan, api, seed, args, report, off, unavailable);
    }
  } catch (e) {
    console.error(`\nFAILED: ${describe(e)}`);
    printReport(report);
    process.exitCode = 1;
    return;
  }
  printReport(report);
  if (args.waitMinutes > 0 && report.invites.length) await approveJoiners(seed, report, args.waitMinutes);
}

// The QA Bot is each group's only owner, so it must approve the phone's claim before the script exits.
async function approveJoiners(seed: Account, report: Report, minutes: number) {
  console.log(`\nWaiting up to ${minutes} min to approve your claim in each group (Ctrl+C to stop)...`);
  const left = new Map(report.invites.map((i) => [i.groupId, i.group]));
  const until = Date.now() + minutes * 60_000;
  while (left.size && Date.now() < until) {
    for (const [gid, name] of left) {
      try {
        const { members } = await seed.call<{ members: { uid: string; pendingParticipantId: string | null; pendingProposedBy: string | null }[] }>('v2ListMembers', { groupId: gid });
        const claim = members.find((m) => m.uid !== seed.accountId && m.pendingParticipantId && !m.pendingProposedBy);
        if (!claim) continue;
        await seed.call('v2ResolveClaim', { operationId: `approve-${gid}-${claim.uid}`, groupId: gid, targetUid: claim.uid, approve: true });
        console.log(`  approved your claim in ${name}`);
        left.delete(gid);
      } catch (e) {
        console.log(`  ${name}: ${describe(e)} (will retry)`);
      }
    }
    if (left.size) await sleep(5000);
  }
  for (const name of left.values()) console.log(`  gave up on ${name}: no claim arrived. Rerun the script for a new group.`);
}

function printReport(r: Report) {
  console.log(`\nCreated ${r.created.length} item(s); skipped ${r.skipped.length}.`);
  for (const s of r.skipped) console.log(`  SKIPPED ${s.scenario} - ${s.reason}`);
  for (const i of r.invites) {
    console.log(`\nJoin "${i.group}" on your phone:`);
    console.log(`  Link: ${i.link}`);
    console.log(`  Code: ${i.token}   (Join with code - paste either one)`);
  }
}

main().catch((e) => { console.error(describe(e)); process.exitCode = 1; });
