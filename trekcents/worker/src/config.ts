// Remote kill switch (docs/HIGH_VALUE_FEATURES_PHASE0.md decision 2). FEATURES_OFF in the Worker vars is a comma
// list of client feature names to switch off. Clients only ever turn features off from this list, never on, and
// ignore names they do not know, so a typo here cannot enable anything.
import { environmentName, type Env } from './env';

const NAME = /^[A-Za-z0-9]{1,64}$/;

const names = (list: string | undefined) => [...new Set((list ?? '').split(',').map((s) => s.trim()).filter((s) => NAME.test(s)))];

export function featuresOff(env: Pick<Env, 'FEATURES_OFF'>): string[] {
  return names(env.FEATURES_OFF).slice(0, 64);
}

// Whether this Worker stores the new data shape a feature writes (decision: the server refuses it while the flag is
// off, so a buggy or early client cannot save what older apps would misread). Off unless FEATURES_ON names it.
export const serverAccepts = (env: Pick<Env, 'FEATURES_ON' | 'FEATURES_OFF'>, feature: string) =>
  names(env.FEATURES_ON).includes(feature) && !names(env.FEATURES_OFF).includes(feature);

// Oldest app version still supported (MIN_APP_VERSION, "major.minor.patch"). Apps older than this show an update-required
// screen. Unset or malformed means no minimum (null), so a typo here can never lock everyone out.
export const minAppVersion = (env: Pick<Env, 'MIN_APP_VERSION'>): string | null => {
  const v = (env.MIN_APP_VERSION ?? '').trim();
  return /^\d{1,6}(\.\d{1,6}){0,2}$/.test(v) ? v : null;
};

// Public and identical for everyone: no account needed, and a short cache so a switch-off reaches clients in minutes.
export const configResponse = (env: Env) =>
  Response.json({ data: { featuresOff: featuresOff(env), environment: environmentName(env), minAppVersion: minAppVersion(env) } }, { headers: { 'cache-control': 'public, max-age=300' } });
