/**
 * Home-screen quick actions (Android static shortcuts, iOS Home Screen Quick Actions). They only open a
 * screen; they carry no data and never save anything. The native side sends `monisplit://<name>`, and only
 * the names below are honoured.
 */
export const QUICK_ACTIONS = {
  scan: '/scan',
  paste: '/paste',
  inbox: '/inbox',
} as const;

export function quickActionPath(name: string): string | null {
  return Object.prototype.hasOwnProperty.call(QUICK_ACTIONS, name) ? QUICK_ACTIONS[name as keyof typeof QUICK_ACTIONS] : null;
}
