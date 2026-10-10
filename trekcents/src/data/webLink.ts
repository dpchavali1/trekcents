// Settings > "Use MoniSplit on the web": asks the Worker for a short-lived code to type into the web app's "Link my phone" page.
import type { Call } from './expenseTransport';

export interface WebLinkCode { code: string; expiresAt: number }

export async function requestWebLinkCode(call: Call): Promise<WebLinkCode> {
  const r = (await call('v2CreateWebLinkCode', {})) as Partial<WebLinkCode> | null;
  if (typeof r?.code !== 'string' || !/^\d{8}$/.test(r.code) || typeof r.expiresAt !== 'number') throw new Error('Unexpected link code response');
  return { code: r.code, expiresAt: r.expiresAt };
}

export const formatLinkCode = (code: string) => `${code.slice(0, 4)} ${code.slice(4)}`;
