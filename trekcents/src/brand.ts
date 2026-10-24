/**
 * MoniSplit's canonical brand layer.
 *
 * These values describe the public brand, not semantic UI states. UI palettes
 * may derive accessible functional colors from them (for example a darker cyan
 * for text) without changing the core identity.
 */
export const MONISPLIT_BRAND = {
  blue: '#1330D4',
  blueTop: '#2648E2',
  blueDeep: '#0E24B0',
  cyan: '#60CDD6',
  paper: '#F4F7FE',
  white: '#F7F8FC',
  ink: '#0E1436',
} as const;

export const MONISPLIT_COPY = {
  promise: 'Shared expenses, without the work.',
  hero: 'Stop entering expenses. Just share them.',
  payoff: 'Spend together. Settle clearly.',
} as const;

export const SUPPORT_EMAIL = 'support@monisplit.com';
