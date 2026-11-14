import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { data });
const fail = (status: number, code: string) => json(status, { error: { details: { code } } });
const session = () => ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
const gdoc = (name: string, cur: string, archivedAt?: number) => ({ seq: 0, entityType: 'group', doc: { name, groupCurrencyCode: cur, archivedAt } });

type Handler = (url: string, body: any) => Response | undefined;
function mockApi(signedIn: boolean, extra: Handler) {
  const calls: { url: string; body: any; headers: Record<string, string> }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(init.body as string) : undefined;
    calls.push({ url, body, headers: (init?.headers ?? {}) as Record<string, string> });
    if (url === '/api/v1/auth/session') return signedIn ? session() : fail(401, 'AUTH_REQUIRED');
    return extra(url, body) ?? json(404, {});
  }));
  return calls;
}
const app = (path: string) => render(<SessionProvider><RouterProvider router={createTestRouter(path)} /></SessionProvider>);
beforeEach(() => { setLanguage('en'); sessionStorage.clear(); });
afterEach(cleanup);

describe('Home', () => {
  it('groups by currency, collapses archived, and hides revoked groups', async () => {
    mockApi(true, (url) => {
      if (url === '/api/v1/me/groups') return ok([
        { groupId: 'g1', role: 'owner', revoked: false, members: 2 }, { groupId: 'g2', role: 'editor', revoked: false, members: 3 },
        { groupId: 'g3', role: 'viewer', revoked: false, members: 1 }, { groupId: 'g4', role: 'editor', revoked: true, members: 1 }]);
      const m = /groups\/(g\d)\/changes/.exec(url);
      if (m) return ok({ items: [{ g1: gdoc('Goa trip', 'INR'), g2: gdoc('Flat', 'EUR'), g3: gdoc('Old trip', 'INR', 5), g4: gdoc('Gone', 'USD') }[m[1]]!] });
    });
    app('/');
    expect(await screen.findByText('Goa trip')).toBeInTheDocument();
    // One list, not one section per currency; the currency is a label on the row.
    expect(screen.queryByRole('region', { name: 'INR' })).toBeNull();
    expect(screen.getByText('Goa trip').closest('a')).toHaveTextContent('INR');
    expect(screen.getByText('Flat').closest('a')).toHaveTextContent('EUR');
    expect(screen.queryByText('Gone')).toBeNull();
    const archived = screen.getByText('Archived groups (1)').closest('details')!;
    expect(archived).not.toHaveAttribute('open');
    expect(archived).toHaveTextContent('Old trip');
  });

  it('keeps known groups visible when a later group read fails', async () => {
    let unavailable = false;
    mockApi(true, (url) => {
      if (url === '/api/v1/me/groups') return ok([{ groupId: 'g1', role: 'owner', revoked: false, members: 2 }]);
      if (url.includes('g1/changes')) return unavailable ? fail(503, 'UNAVAILABLE') : ok({ items: [gdoc('Goa trip', 'INR')] });
    });
    app('/'); await screen.findByText('Goa trip');
    unavailable = true; window.dispatchEvent(new Event('focus'));
    await screen.findByRole('alert');
    expect(screen.getByText('Goa trip')).toBeInTheDocument();
  });

  it('retries a group creation with the exact same IDs and payload', async () => {
    let attempts = 0;
    const calls = mockApi(true, (url) => {
      if (url === '/api/v1/me/groups') return ok([]);
      if (url.endsWith('v2CreateGroup')) return ++attempts === 1 ? fail(503, 'UNAVAILABLE') : ok({});
    });
    app('/');
    await userEvent.type(await screen.findByLabelText('Group name'), 'Trip');
    await userEvent.type(screen.getByLabelText('Your name in this group'), 'Asha');
    await userEvent.click(screen.getByRole('button', { name: 'Create group' }));
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: 'Create group' }));
    await waitFor(() => expect(attempts).toBe(2));
    const creates = calls.filter((c) => c.url.endsWith('v2CreateGroup'));
    expect(creates[1].body).toEqual(creates[0].body);
  });

  it('creates a group with the CSRF token and a creator participant', async () => {
    const calls = mockApi(true, (url) => {
      if (url === '/api/v1/me/groups') return ok([]);
      if (url === '/api/v1/call/v2CreateGroup') return ok({});
    });
    app('/');
    await userEvent.type(await screen.findByLabelText('Group name'), 'Trip');
    await userEvent.type(screen.getByLabelText('Your name in this group'), 'Asha');
    await userEvent.selectOptions(screen.getByLabelText('Currency'), 'USD');
    await userEvent.click(screen.getByRole('button', { name: 'Create group' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('v2CreateGroup'))).toBe(true));
    const c = calls.find((x) => x.url.endsWith('v2CreateGroup'))!;
    expect(c.headers['X-TrekCents-CSRF']).toBe('tok');
    expect(c.body).toMatchObject({ name: 'Trip', groupCurrencyCode: 'USD', participants: [{ displayName: 'Asha' }] });
    expect(c.body.creatorParticipantId).toBe(c.body.participants[0].participantId);
  });

  it('sends a trimmed description when given, none when blank, and blocks one over 3 lines', async () => {
    const calls = mockApi(true, (url) => {
      if (url === '/api/v1/me/groups') return ok([]);
      if (url === '/api/v1/call/v2CreateGroup') return ok({});
    });
    app('/');
    await userEvent.type(await screen.findByLabelText('Group name'), 'Trip');
    await userEvent.type(screen.getByLabelText('Your name in this group'), 'Asha');
    const about = screen.getByLabelText('What is this group for? (optional)');
    await userEvent.type(about, 'a{Enter}b{Enter}c{Enter}d');
    expect(screen.getByRole('alert')).toHaveTextContent('Keep it to 3 short lines, at most 200 characters.');
    expect(screen.getByRole('button', { name: /Create group/ })).toBeDisabled();
    await userEvent.clear(about);
    await userEvent.type(about, '  Goa, Dec 12-16 {Enter}{Enter}{Enter}  beach week ');
    await userEvent.click(screen.getByRole('button', { name: /Create group/ }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('v2CreateGroup'))).toBe(true));
    expect(calls.find((c) => c.url.endsWith('v2CreateGroup'))!.body.description).toBe('Goa, Dec 12-16\n\nbeach week');
  });

  it('a blank description is not sent', async () => {
    const calls = mockApi(true, (url) => {
      if (url === '/api/v1/me/groups') return ok([]);
      if (url === '/api/v1/call/v2CreateGroup') return ok({});
    });
    app('/');
    await userEvent.type(await screen.findByLabelText('Group name'), 'Flat');
    await userEvent.type(screen.getByLabelText('Your name in this group'), 'Asha');
    await userEvent.type(screen.getByLabelText('What is this group for? (optional)'), '  {Enter} ');
    await userEvent.click(screen.getByRole('button', { name: /Create group/ }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('v2CreateGroup'))).toBe(true));
    expect(calls.find((c) => c.url.endsWith('v2CreateGroup'))!.body).not.toHaveProperty('description');
  });

  it('the invite preview shows what the group is for', async () => {
    mockApi(true, (url) => {
      if (url.endsWith('v2PreviewInvite')) return ok({ groupName: 'Goa trip', peopleCount: 2, invitedBy: 'Ravi', role: 'editor', expiresAt: 9, alreadyMember: false, description: 'Dec 12-16, beach week' });
    });
    app(`/join/${TOKEN}`);
    expect(await screen.findByText('Dec 12-16, beach week')).toBeInTheDocument();
  });

  it('purpose chips suggest a group name, keep a typed one, and are not sent', async () => {
    const calls = mockApi(true, (url) => {
      if (url === '/api/v1/me/groups') return ok([]);
      if (url === '/api/v1/call/v2CreateGroup') return ok({});
    });
    app('/');
    const name = await screen.findByLabelText('Group name');
    const home = screen.getByRole('button', { name: 'Home' });
    await userEvent.click(home);
    expect(home).toHaveAttribute('aria-pressed', 'true');
    expect(name).toHaveValue('Our flat');
    expect(name).toHaveAttribute('placeholder', 'Our flat');
    await userEvent.click(screen.getByRole('button', { name: 'Work' }));
    expect(name).toHaveValue('Team lunch');
    await userEvent.clear(name);
    await userEvent.type(name, 'Flat 4B');
    await userEvent.click(screen.getByRole('button', { name: 'Event' }));
    expect(name).toHaveValue('Flat 4B');
    await userEvent.type(screen.getByLabelText('Your name in this group'), 'Asha');
    await userEvent.click(screen.getByRole('button', { name: 'Create group' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('v2CreateGroup'))).toBe(true));
    const c = calls.find((x) => x.url.endsWith('v2CreateGroup'))!;
    expect(c.body).toMatchObject({ name: 'Flat 4B' });
    expect(JSON.stringify(c.body)).not.toMatch(/purpose/i);
  });
});

describe('/join/:token', () => {
  it('signed out: generic landing when the name lookup fails, no signed-in preview, token never shown', async () => {
    const calls = mockApi(false, () => undefined);
    app(`/join/${TOKEN}`);
    await screen.findByRole('button', { name: 'Sign in to continue' });
    await waitFor(() => expect(calls.some((c) => c.url === '/api/v1/invites/name')).toBe(true));
    expect(screen.getByText(/Sign in to see which group it is/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(TOKEN);
    expect(calls.filter((c) => c.url.includes('Invite'))).toEqual([]);
  });

  it('signed out: names the group before asking for an email, with the token in the body and not the URL', async () => {
    const calls = mockApi(false, (url) => (url === '/api/v1/invites/name' ? ok({ groupName: 'Flat 4B' }) : undefined));
    app(`/join/${TOKEN}`);
    expect(await screen.findByText("You're joining Flat 4B")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in to continue' })).toBeInTheDocument();
    const lookup = calls.find((c) => c.url === '/api/v1/invites/name')!;
    expect(lookup.body).toEqual({ token: TOKEN });
    expect(calls.every((c) => !c.url.includes(TOKEN))).toBe(true);
    // The sign-in page carries the name on (a pending invite), instead of greeting a newcomer with "Welcome back".
    await userEvent.click(screen.getByRole('button', { name: 'Sign in to continue' }));
    await screen.findByRole('button', { name: 'Email me a code' });
    await waitFor(() => expect(document.querySelector('.eyebrow + h2#signin-email')?.previousElementSibling).toHaveTextContent("You're joining Flat 4B"));
    expect(screen.queryByText('Welcome back')).toBeNull();
  });

  it('the sign-in page greets neutrally without an invite', async () => {
    mockApi(false, (url) => (url === '/api/v1/auth/methods' ? ok({ email: true }) : undefined));
    app('/sign-in');
    expect(await screen.findByText('Welcome')).toBeInTheDocument();
    expect(screen.queryByText('Welcome back')).toBeNull();
  });

  it('a malformed token gets the same generic message and no API call', async () => {
    const calls = mockApi(true, () => undefined);
    app('/join/abc');
    expect(await screen.findByRole('alert')).toHaveTextContent('This invite link is not valid');
    expect(calls.filter((c) => c.url.includes('Invite'))).toEqual([]);
  });

  it('previews first and joins only on the explicit click, then asks which person, then leaves the token URL', async () => {
    const calls = mockApi(true, (url) => {
      if (url.endsWith('v2PreviewInvite')) return ok({ groupName: 'Goa trip', peopleCount: 2, invitedBy: 'Ravi', role: 'editor', expiresAt: 9, alreadyMember: false });
      if (url.endsWith('v2RedeemInvite')) return ok({ groupId: 'g1', role: 'editor', alreadyMember: false });
      if (url.includes('g1/changes')) return ok({ items: [
        { entityType: 'participant', doc: { participantId: 'p1', displayName: 'Ravi', isActive: true, claimedByUid: 'u9' } },
        { entityType: 'participant', doc: { participantId: 'p2', displayName: 'Asha', isActive: true } }] });
      if (url.endsWith('v2LinkSelf')) return ok({});
      if (url === '/api/v1/me/groups') return ok([]);
    });
    app(`/join/${TOKEN}`);
    expect(await screen.findByText('Goa trip')).toBeInTheDocument();
    expect(calls.some((c) => c.url.endsWith('v2RedeemInvite'))).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Join group' }));
    await screen.findByRole('heading', { name: 'Which person are you?' });
    expect(screen.queryByRole('button', { name: 'Ravi' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Asha' }));
    await screen.findByRole('heading', { name: 'Your groups' });
    expect(calls.find((c) => c.url.endsWith('v2LinkSelf'))!.body).toMatchObject({ groupId: 'g1', participantId: 'p2' });
    expect(sessionStorage.length).toBe(0);
  });

  it('a link made for one person says who it is for, skips the picker and links straight away', async () => {
    const calls = mockApi(true, (url) => {
      if (url.endsWith('v2PreviewInvite')) return ok({ groupName: 'Goa trip', peopleCount: 2, invitedBy: 'Ravi', role: 'editor', expiresAt: 9, alreadyMember: false, participantName: 'Asha' });
      if (url.endsWith('v2RedeemInvite')) return ok({ groupId: 'g1', role: 'editor', alreadyMember: false, linkedParticipantId: 'p2' });
      if (url === '/api/v1/me/groups') return ok([]);
    });
    app(`/join/${TOKEN}`);
    expect(await screen.findByText('This link is for Asha. After you join, you are linked to them.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Join group' }));
    await screen.findByRole('heading', { name: 'Your groups' });
    expect(calls.some((c) => c.url.includes('/changes') || c.url.endsWith('v2LinkSelf'))).toBe(false);
  });

  it('a taken person on a one-person link gives a clear message and no picker', async () => {
    mockApi(true, (url) => {
      if (url.endsWith('v2PreviewInvite')) return ok({ groupName: 'Goa trip', peopleCount: 2, invitedBy: null, role: 'editor', expiresAt: 9, alreadyMember: false, participantName: 'Asha' });
      if (url.endsWith('v2RedeemInvite')) return fail(412, 'PARTICIPANT_CLAIMED');
    });
    app(`/join/${TOKEN}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Join group' }));
    expect(await screen.findByText(/already taken/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Which person are you?' })).toBeNull();
  });

  it('when the owner must approve, picking a person shows a waiting message', async () => {
    mockApi(true, (url) => {
      if (url.endsWith('v2PreviewInvite')) return ok({ groupName: 'Goa trip', peopleCount: 2, invitedBy: 'Ravi', role: 'editor', expiresAt: 9, alreadyMember: false });
      if (url.endsWith('v2RedeemInvite')) return ok({ groupId: 'g1', role: 'editor', alreadyMember: false });
      if (url.includes('g1/changes')) return ok({ items: [{ entityType: 'participant', doc: { participantId: 'p2', displayName: 'Asha', isActive: true } }] });
      if (url.endsWith('v2LinkSelf')) return ok({ revision: 2, doc: { pendingParticipantId: 'p2' } });
    });
    app(`/join/${TOKEN}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Join group' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Asha' }));
    expect(await screen.findByText('Waiting for the group owner to confirm you are Asha.')).toBeInTheDocument();
    expect(sessionStorage.length).toBe(0);
  });

  it('retries loading people after joining without redeeming the invite again', async () => {
    let attempts = 0;
    const calls = mockApi(true, (url) => {
      if (url.endsWith('v2PreviewInvite')) return ok({ groupName: 'Goa trip', peopleCount: 2, invitedBy: null, role: 'editor', expiresAt: 9, alreadyMember: false });
      if (url.endsWith('v2RedeemInvite')) return ok({ groupId: 'g1', role: 'editor', alreadyMember: false });
      if (url.includes('g1/changes')) return ++attempts === 1 ? fail(503, 'UNAVAILABLE') : ok({ items: [{ entityType: 'participant', doc: { participantId: 'p2', displayName: 'Asha', isActive: true } }] });
    });
    app(`/join/${TOKEN}`); await screen.findByText('Goa trip');
    await userEvent.click(screen.getByRole('button', { name: 'Join group' }));
    await screen.findByRole('alert');
    expect(screen.queryByRole('heading', { name: 'Your groups' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Asha' })).toBeInTheDocument();
    expect(calls.filter((c) => c.url.endsWith('v2RedeemInvite'))).toHaveLength(1);
  });

  it('loads people added beyond the first feed page', async () => {
    const calls = mockApi(true, (url) => {
      if (url.endsWith('v2PreviewInvite')) return ok({ groupName: 'Goa trip', peopleCount: 2, invitedBy: null, role: 'editor', expiresAt: 9, alreadyMember: false });
      if (url.endsWith('v2RedeemInvite')) return ok({ groupId: 'g1', role: 'editor', alreadyMember: false });
      if (url.includes('since=0')) return ok({ items: [], nextSeq: 200, hasMore: true });
      if (url.includes('since=200')) return ok({ items: [{ entityType: 'participant', doc: { participantId: 'p2', displayName: 'Asha', isActive: true } }], nextSeq: 201, hasMore: false });
    });
    app(`/join/${TOKEN}`); await screen.findByText('Goa trip');
    await userEvent.click(screen.getByRole('button', { name: 'Join group' }));
    expect(await screen.findByRole('button', { name: 'Asha' })).toBeInTheDocument();
    expect(calls.some((c) => c.url.includes('since=200'))).toBe(true);
  });

  it('offers phone linking with instructions, and comes back to the invite afterwards', async () => {
    let linked = false;
    mockApi(true, (url) => {
      if (url.endsWith('v2PreviewInvite')) return ok({ groupName: 'Goa trip', peopleCount: 2, invitedBy: 'Ravi', role: 'editor', expiresAt: 9, alreadyMember: linked });
      if (url === '/api/v1/auth/link') { linked = true; return ok({ uid: 'phone-uid' }); }
    });
    app(`/join/${TOKEN}`);
    await screen.findByText('Goa trip');
    expect(screen.getByText(/Already use MoniSplit on your phone\?/)).toBeInTheDocument();
    expect(screen.getByText(/Settings, then "Use MoniSplit on the web"/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Link my phone' }));
    await userEvent.type(await screen.findByLabelText('8-digit code from your phone'), '12345678');
    await userEvent.click(screen.getByRole('button', { name: 'Link my phone' }));
    await userEvent.click(await screen.findByRole('link', { name: 'Back to your invite' }));
    expect(await screen.findByText('You are already in this group.')).toBeInTheDocument();
  });

  it('signed out: the landing page also says how to link a phone account', async () => {
    mockApi(false, () => undefined);
    app(`/join/${TOKEN}`);
    expect(await screen.findByText(/Already use MoniSplit on your phone\?/)).toBeInTheDocument();
  });

  it('every server failure looks the same', async () => {
    mockApi(true, (url) => (url.endsWith('v2PreviewInvite') ? fail(404, 'INVITE_INVALID') : undefined));
    app(`/join/${TOKEN}`);
    expect(await screen.findByRole('alert')).toHaveTextContent('This invite link is not valid');
  });

  it('offers a retry after a temporary preview failure without discarding the invite', async () => {
    let attempts = 0;
    mockApi(true, (url) => {
      if (url.endsWith('v2PreviewInvite')) return ++attempts === 1
        ? fail(503, 'UNAVAILABLE')
        : ok({ groupName: 'Goa trip', peopleCount: 2, invitedBy: null, role: 'editor', expiresAt: 9, alreadyMember: false });
    });
    app(`/join/${TOKEN}`);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not open this invite');
    expect(screen.queryByText('This invite link is not valid')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Goa trip')).toBeInTheDocument();
    expect(attempts).toBe(2);
  });

  it('allows another join attempt after a temporary server failure', async () => {
    let attempts = 0;
    mockApi(true, (url) => {
      if (url.endsWith('v2PreviewInvite')) return ok({ groupName: 'Goa trip', peopleCount: 2, invitedBy: null, role: 'editor', expiresAt: 9, alreadyMember: false });
      if (url.endsWith('v2RedeemInvite')) return ++attempts === 1 ? fail(503, 'UNAVAILABLE') : ok({ groupId: 'g1', role: 'editor', alreadyMember: false });
      if (url.includes('g1/changes')) return ok({ items: [] });
      if (url === '/api/v1/me/groups') return ok([]);
    });
    app(`/join/${TOKEN}`);
    await screen.findByText('Goa trip');
    await userEvent.click(screen.getByRole('button', { name: 'Join group' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not open this invite');
    await userEvent.click(screen.getByRole('button', { name: 'Join group' }));
    expect(await screen.findByRole('heading', { name: 'Your groups' })).toBeInTheDocument();
    expect(attempts).toBe(2);
  });

  it('survives sign-in: stashed in this tab only, resumed after the session appears', async () => {
    let signedIn = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/v1/auth/session') return signedIn ? session() : fail(401, 'AUTH_REQUIRED');
      if (url === '/api/v1/auth/email/start') return ok({ sent: true });
      if (url === '/api/v1/auth/email/verify') { signedIn = true; return ok({ uid: 'u1', csrfToken: 'tok' }); }
      if (url.endsWith('v2PreviewInvite')) return ok({ groupName: 'Goa trip', peopleCount: 1, invitedBy: null, role: 'viewer', expiresAt: 9, alreadyMember: false });
      return json(404, {});
    }));
    app(`/join/${TOKEN}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in to continue' }));
    await userEvent.type(await screen.findByLabelText('Email'), 'a@b.co');
    await userEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
    await userEvent.type(await screen.findByLabelText('6-digit code'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Goa trip')).toBeInTheDocument();
  });
});
