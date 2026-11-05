// At the group's live-link cap the web says what to do next instead of "Could not save…".
import { describe, expect, it } from 'vitest';
import { guestLinkError } from '../src/routes/GuestLinkPanel';

const limit = Object.assign(new Error('x'), { code: 'LIMIT_REACHED' });

describe('guestLinkError', () => {
  it('tells the owner to revoke one and a member to ask the owner', () => {
    expect(guestLinkError(limit, true)).toBe('This group already has 5 active view-only links. Revoke one to make another.');
    expect(guestLinkError(limit, false)).toBe('This group already has 5 active view-only links. Ask the group owner to revoke one.');
  });
  it('leaves other errors to the usual message', () => {
    expect(guestLinkError(Object.assign(new Error('x'), { code: 'OFFLINE' }), true)).not.toMatch(/view-only links/);
  });
});
