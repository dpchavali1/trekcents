// Which push notifications an account gets, per topic (Settings > Notifications). Shared by the app and the worker.
// Every topic is on unless the person turned it off. A push with no topic (the "check for updates" notice sent when
// someone's access to a group ends) is always sent: it is about the person's own access, not group activity.
//
// Topic  -> server push kinds (worker callers of sendPush)
//   expenses -> 'expense'   an expense you added or paid was changed, deleted or restored (expenses.ts)
//   joined   -> 'joined'    someone joined your group (invites.ts)
//   requests -> 'request'   a change needs your approval, a reminder, approved / declined / expired, ownership changed (membership.ts)
//   payments -> 'settlement' (settlementRequests.ts) and 'request' confirmedByOwner (an owner confirmed a payment made to you)
//   renamed  -> 'renamed'   a group's name changed (membership.ts renameGroup)
import { record, ValidationError } from './groupCommands';

export const NOTIFICATION_TOPICS = ['expenses', 'joined', 'requests', 'payments', 'renamed'] as const;
export type NotificationTopic = typeof NOTIFICATION_TOPICS[number];
export type NotificationPrefs = Record<NotificationTopic, boolean>;

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = { expenses: true, joined: true, requests: true, payments: true, renamed: true };

// { prefs: { <topic>: boolean, ... } } with at least one topic; unknown topics and non-booleans are rejected.
export function parseSetNotificationPrefs(v: unknown): { prefs: Partial<NotificationPrefs> } {
  const r = record(v, ['prefs']);
  const p = record(r.prefs, NOTIFICATION_TOPICS, 'prefs');
  const out: Partial<NotificationPrefs> = {};
  for (const k of NOTIFICATION_TOPICS) {
    if (p[k] === undefined) continue;
    if (typeof p[k] !== 'boolean') throw new ValidationError(`prefs.${k}`);
    out[k] = p[k];
  }
  if (Object.keys(out).length === 0) throw new ValidationError('prefs');
  return { prefs: out };
}
