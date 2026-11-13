// Review 11-11 improvement 3: the web reuses a still-live view-only link instead of making one per copy, and a failed
// clipboard write shows the text to copy by hand.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const calls: { name: string; body: unknown }[] = [];
let listed: unknown = [];
let made = 0;
vi.mock('../src/auth/api', () => ({
  call: vi.fn(async (name: string, body: unknown) => {
    calls.push({ name, body });
    if (name === 'v2CreateGuestLink') { made++; return { linkId: `l${made}`, token: `tok${made}`, expiresAt: NOW + 30 * DAY }; }
    if (name === 'v2ListGuestLinks') { if (listed instanceof Error) throw listed; return listed; }
    throw new Error(`unexpected ${name}`);
  }),
}));
vi.mock('../src/auth/session', () => ({ useSession: () => ({ state: { status: 'in', session: { uid: 'u1' } } }) }));
vi.mock('../src/groups/exportFile', () => ({
  canExport: () => true, buildCsv: () => '', csvFileName: () => 'x.csv', downloadCsv: () => undefined, buildSummary: () => 'summary',
  buildSettlementText: (_g: string, _s: unknown, _n: number, _l: unknown, link: string | null) => `settle ${link ?? ''}`.trim(),
}));

import { clearHeldGuestLinks, MIN_REUSE_MS, shareableGuestLink } from '../src/groups/guestLinkReuse';
import { ExportPanel } from '../src/routes/ExportPanel';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const live = (linkId: string, over: object = {}) => ({ linkId, mine: true, createdAt: NOW, expiresAt: NOW + 30 * DAY, revokedAt: null, ...over });
const creates = () => calls.filter((c) => c.name === 'v2CreateGuestLink').length;

beforeEach(() => { calls.length = 0; made = 0; listed = []; clearHeldGuestLinks(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('shareableGuestLink', () => {
  it('reuses a link the server still lists as live and mine', async () => {
    const first = await shareableGuestLink('u1', 'g1', 'https://w', NOW);
    listed = [live('l1')];
    expect(await shareableGuestLink('u1', 'g1', 'https://w', NOW)).toBe(first);
    expect(await shareableGuestLink('u1', 'g1', 'https://w', NOW)).toBe(first);
    expect(creates()).toBe(1);
  });
  it('makes a new link when the held one is revoked, unlisted, near expiry, or the list cannot be read', async () => {
    for (const next of [[live('l1', { revokedAt: NOW - 1 })], [], [live('l1', { expiresAt: NOW + MIN_REUSE_MS - 1 })], new Error('offline')]) {
      clearHeldGuestLinks(); made = 0; calls.length = 0;
      await shareableGuestLink('u1', 'g1', 'https://w', NOW);
      listed = next;
      expect(await shareableGuestLink('u1', 'g1', 'https://w', NOW)).toBe('https://w/g/tok2');
      listed = [];
    }
  });
  it('is scoped by uid and group, and cleared on sign-out', async () => {
    await shareableGuestLink('u1', 'g1', 'https://w', NOW);
    listed = [live('l1')];
    expect(await shareableGuestLink('u2', 'g1', 'https://w', NOW)).toBe('https://w/g/tok2');
    expect(await shareableGuestLink('u1', 'g2', 'https://w', NOW)).toBe('https://w/g/tok3');
    clearHeldGuestLinks();
    expect(await shareableGuestLink('u1', 'g1', 'https://w', NOW)).toBe('https://w/g/tok4');
  });
  it('does not hold a link whose create finished after a sign-out', async () => {
    const pending = shareableGuestLink('u1', 'g1', 'https://w', NOW);
    clearHeldGuestLinks();
    await pending;
    listed = [live('l1')];
    await shareableGuestLink('u1', 'g1', 'https://w', NOW);
    expect(creates()).toBe(2);
  });

  it('stops, without making a link, when the account changes while the held link is checked', async () => {
    await shareableGuestLink('u1', 'g1', 'https://w', NOW);
    listed = Object.assign(new Error('stale'), { status: 0, code: 'STALE_ACCOUNT' });
    await expect(shareableGuestLink('u1', 'g1', 'https://w', NOW)).rejects.toMatchObject({ code: 'STALE_ACCOUNT' });
    expect(creates()).toBe(1);

    // Signed out (or switched) while the list was in flight, even though the list itself came back.
    listed = [live('l1')];
    const pending = shareableGuestLink('u1', 'g1', 'https://w', NOW);
    clearHeldGuestLinks();
    await expect(pending).rejects.toMatchObject({ code: 'STALE_ACCOUNT' });
    expect(creates()).toBe(1);
  });
});

describe('ExportPanel copy with view-only link', () => {
  const panel = () => render(<ExportPanel id="x" open groupId="g1" snap={{} as never} refresh={async () => undefined} canLink />);

  it('repeated copies share one link', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    panel();
    fireEvent.click(screen.getByRole('button', { name: 'Copy with view-only link' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Make link and copy' })); // a new link asks first
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    listed = [{ linkId: 'l1', mine: true, expiresAt: Date.now() + 30 * DAY, revokedAt: null }];
    fireEvent.click(screen.getByRole('button', { name: 'Copy with view-only link' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    expect(writeText.mock.calls.map((c) => (c as unknown[])[0])).toEqual(Array(2).fill(`settle ${location.origin}/g/tok1`));
    expect(creates()).toBe(1);
    expect(screen.queryByRole('button', { name: 'Make link and copy' })).toBeNull(); // reuse needs no confirm
  });

  it('shows the warning before making a new link, and Cancel makes none', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    panel();
    fireEvent.click(screen.getByRole('button', { name: 'Copy with view-only link' }));
    expect(await screen.findByText(/Anyone with this link can see the group's full report/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Make link and copy' })).toBeNull());
    expect(creates()).toBe(0);
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the message to copy by hand when the clipboard refuses', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => { throw new Error('denied'); }) }, configurable: true });
    panel();
    fireEvent.click(screen.getByRole('button', { name: 'Copy with view-only link' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Make link and copy' }));
    const box = await screen.findByRole('textbox', { name: 'Message to copy' });
    expect((box as HTMLTextAreaElement).value).toBe(`settle ${location.origin}/g/tok1`);
    expect(screen.getByRole('alert').textContent).toMatch(/Could not copy/);
  });
});
