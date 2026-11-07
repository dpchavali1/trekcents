// Minimum supported app version (GET /v1/config `minAppVersion`, MIN_APP_VERSION on the Worker). The app is blocked
// only when the server names a valid minimum and this build is positively older. A missing, unreachable or malformed
// value never blocks, so a bad config cannot lock anyone out.
const VERSION = /^\d{1,6}(\.\d{1,6}){0,2}$/;

const parse = (v: unknown): [number, number, number] | null => {
  if (typeof v !== 'string' || !VERSION.test(v.trim())) return null;
  const [a = 0, b = 0, c = 0] = v.trim().split('.').map(Number);
  return [a, b, c];
};

export function isUpdateRequired(current: unknown, config: unknown): boolean {
  const min = parse((config as { minAppVersion?: unknown } | null)?.minAppVersion);
  const now = parse(current);
  if (!min || !now) return false;
  for (let i = 0; i < 3; i++) if (now[i] !== min[i]) return now[i]! < min[i]!;
  return false;
}

// True only when both are valid versions and `candidate` is positively newer (store update prompts).
export function isNewerVersion(candidate: unknown, current: unknown): boolean {
  const next = parse(candidate);
  const now = parse(current);
  if (!next || !now) return false;
  for (let i = 0; i < 3; i++) if (now[i] !== next[i]) return next[i]! > now[i]!;
  return false;
}
