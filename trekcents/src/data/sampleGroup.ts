// "Try with a sample group": a cloud group the person owns alone, filled from the shared scenario plan so they can see
// balances, settle-up and history before entering real data. Not the local-only Sample trip in ./sample.ts: this one is
// stored on the server like any group, so it exercises sync too, and it is deleted for real with v2DeleteGroup.
import type { CreateGroupRequest } from '../domain/groupCommands';
import { buildSamplePlan, personId, type Plan } from '../domain/seedScenarios';
import type { Call } from './expenseTransport';
import type { GroupActionDeps } from './groupActions';
import { runCloudCommand, type CloudResult } from './session';
import { isEnabled, type Feature } from '../config/features';

// The plan's group id starts with this, which is how the app tells a cloud sample from a real group.
export const isCloudSample = (groupId: string) => groupId.startsWith('sample-');

const DELETE_GROUP = 'v2DeleteGroup';

export interface SampleInput { currencyCode: string; timeZone: string; youName: string; groupName: string }

/**
 * Applies the plan's steps (after the group exists). Operation ids are `runId-planKey-stepId`, so running it again
 * after a lost response replays instead of duplicating. Steps a sample never uses are skipped, not guessed at.
 */
export async function applyPlanSteps(call: Call, plan: Plan, on: (f: Feature) => boolean = isEnabled): Promise<{ skipped: string[] }> {
  const gid = plan.groupId;
  const P = (k: string) => personId(plan.runId, k);
  const opId = (id: string) => `${plan.runId}-${plan.key}-${id}`;
  const revisions = new Map<string, number>();
  const skipped: string[] = [];
  for (const step of plan.steps) {
    if (step.feature && !on(step.feature)) { skipped.push(step.scenario); continue; }
    try {
    switch (step.t) {
      case 'expense': {
        const r = (await call('v2CreateExpense', { operationId: opId(step.id), groupId: gid, expense: step.fields })) as { revision: number };
        revisions.set(step.fields.expenseId, r.revision);
        break;
      }
      case 'update': {
        const r = (await call('v2UpdateExpense', {
          operationId: opId(step.id), groupId: gid, expectedRevision: revisions.get(step.fields.expenseId), expense: step.fields,
        })) as { revision: number };
        revisions.set(step.fields.expenseId, r.revision);
        break;
      }
      case 'delete':
        await call('v2DeleteExpense', { operationId: opId(step.id), groupId: gid, expenseId: step.expenseId, expectedRevision: revisions.get(step.expenseId) });
        break;
      case 'addPerson':
        await call('v2AddParticipant', {
          operationId: opId(step.id), groupId: gid, participantId: P(step.personKey),
          displayName: plan.people.find((p) => p.key === step.personKey)!.name, joiningPolicy: 'PROSPECTIVE', effectiveFromDate: step.effectiveFrom,
        });
        revisions.set(P(step.personKey), 1);
        break;
      case 'recurring':
        await call('v2CreateRecurring', { operationId: opId(step.id), groupId: gid, recurring: step.fields });
        break;
      default:
        skipped.push(step.scenario); // leave, settlement requests, receipts and approval need a second account or server flags
    }
    } catch (e) {
      // A server with that feature off answers INVALID_ARGUMENT: leave that one example out rather than the whole sample.
      if (!step.feature || (e as { details?: { code?: unknown } } | null)?.details?.code !== 'INVALID_ARGUMENT') throw e;
      skipped.push(step.scenario);
    }
  }
  return { skipped };
}

export function createSampleGroupActions(d: GroupActionDeps, createGroup: (req: CreateGroupRequest) => Promise<CloudResult<{ uid: string; groupId: string }>>) {
  return {
    async createSampleGroup(input: SampleInput): Promise<CloudResult<{ uid: string; groupId: string }>> {
      const call = d.call;
      if (!call) return { ok: false, code: 'NOT_CONFIGURED' };
      const runId = d.uuid().replace(/-/g, '').slice(0, 10);
      const plan = buildSamplePlan({ runId, now: d.now(), currency: input.currencyCode, timeZone: input.timeZone, youName: input.youName, groupName: input.groupName });
      const participants = plan.people.filter((p) => !p.lateFrom).map((p) => ({ participantId: personId(runId, p.key), displayName: p.name }));
      const made = await createGroup({
        operationId: `${runId}-${plan.key}-create`, groupId: plan.groupId, name: plan.name, description: plan.description,
        groupCurrencyCode: plan.currency, accountingTimeZone: plan.timeZone, accountingStartDate: plan.startDate,
        participants, creatorParticipantId: personId(runId, plan.phoneKey),
      });
      if (!made.ok) return made;
      const filled = await runCloudCommand(d.session, () => applyPlanSteps(call, plan));
      if (!filled.ok) {
        // Half a sample is worse than none: take it back off the server and this phone, best effort.
        await removeSample(d, made.value.uid, plan.groupId);
        return filled;
      }
      await rememberItems(d, plan, filled.value.skipped);
      return { ok: true, value: { uid: made.value.uid, groupId: plan.groupId } };
    },

    /** Deletes the sample on the server, then from this phone. A group the server no longer has counts as already deleted. */
    async deleteSampleGroup(groupId: string): Promise<CloudResult<null>> {
      if (!isCloudSample(groupId)) return { ok: false, code: 'INVALID_ARGUMENT' };
      const call = d.call;
      if (!call) return { ok: false, code: 'NOT_CONFIGURED' };
      let uid = '';
      const r = await runCloudCommand(d.session, async (u) => {
        uid = u;
        await call(DELETE_GROUP, { operationId: d.uuid(), groupId });
        return null;
      });
      if (!r.ok && r.code !== 'ACCESS_DENIED') return r;
      await d.groups.removeFromPhone(uid, groupId, { discardPending: true });
      return { ok: true, value: null };
    },
  };
}

// Item rows live only on the phone that made the expense, so the sample's creator gets them here.
async function rememberItems(d: GroupActionDeps, plan: Plan, skipped: readonly string[]) {
  if (!d.rememberSampleItems) return;
  for (const step of plan.steps) {
    if (step.t !== 'expense' || !step.items || skipped.includes(step.scenario)) continue;
    try { await d.rememberSampleItems(step.fields.expenseId, step.items, plan.currency); } catch { /* reopens as a plain split */ }
  }
}

async function removeSample(d: GroupActionDeps, uid: string, groupId: string) {
  try {
    if (d.call) await d.call(DELETE_GROUP, { operationId: d.uuid(), groupId });
  } catch { /* the server copy can still be deleted from the app later */ }
  try {
    await d.groups.removeFromPhone(uid, groupId, { discardPending: true });
  } catch { /* nothing more to do */ }
}
