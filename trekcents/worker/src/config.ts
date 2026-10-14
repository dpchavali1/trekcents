// Remote kill switch (docs/HIGH_VALUE_FEATURES_PHASE0.md decision 2). FEATURES_OFF in the Worker vars is a comma
// list of client feature names to switch off. Clients only ever turn features off from this list, never on, and
// ignore names they do not know, so a typo here cannot enable anything.
import type { Env } from './env';

const NAME = /^[A-Za-z0-9]{1,64}$/;

export function featuresOff(env: Pick<Env, 'FEATURES_OFF'>): string[] {
  const names = (env.FEATURES_OFF ?? '').split(',').map((s) => s.trim()).filter((s) => NAME.test(s));
  return [...new Set(names)].slice(0, 64);
}

// Public and identical for everyone: no account needed, and a short cache so a switch-off reaches clients in minutes.
export const configResponse = (env: Env) =>
  Response.json({ data: { featuresOff: featuresOff(env) } }, { headers: { 'cache-control': 'public, max-age=300' } });
