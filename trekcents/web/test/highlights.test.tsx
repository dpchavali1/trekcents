import axe from 'axe-core';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WhatsNew } from '../src/components/WhatsNew';
import { Highlights } from '../src/routes/Highlights';
import { Help } from '../src/routes/Help';
import { setLanguage } from '../src/i18n';
import { WHATS_NEW_ID } from '../../src/help/highlights';

const on = vi.hoisted(() => ({ set: new Set<string>() }));
vi.mock('../../src/config/features', async (orig) => ({ ...(await orig<object>()), isEnabled: (f: string) => on.set.has(f) }));

beforeEach(() => { on.set = new Set(['advancedSplits']); localStorage.clear(); setLanguage('en'); });
afterEach(cleanup);

const wrap = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('web What\'s new', () => {
  beforeEach(() => { localStorage.setItem('trekcents.whatsNew.seen', 'older-release'); });
  it('a first visit records the current release and shows nothing, then a later release shows', () => {
    localStorage.clear();
    const { unmount } = wrap(<WhatsNew />);
    expect(screen.queryByRole('heading', { name: "What's new in MoniSplit" })).toBeNull();
    expect(localStorage.getItem('trekcents.whatsNew.seen')).toBe(WHATS_NEW_ID);
    unmount();
    localStorage.setItem('trekcents.whatsNew.seen', 'older-release'); // as a later release's id change would
    wrap(<WhatsNew />);
    expect(screen.getByRole('heading', { name: "What's new in MoniSplit" })).toBeInTheDocument();
  });
  it('shows once, dismisses, and is remembered', async () => {
    const user = userEvent.setup();
    const { unmount } = wrap(<WhatsNew />);
    expect(screen.getByRole('heading', { name: "What's new in MoniSplit" })).toBeInTheDocument();
    expect(screen.getByText('More ways to split')).toBeInTheDocument();
    expect(screen.queryByText('Bring a Splitwise group over')).toBeNull(); // splitwiseImport is off
    await user.click(screen.getByRole('button', { name: 'Got it' }));
    expect(screen.queryByRole('heading', { name: "What's new in MoniSplit" })).toBeNull();
    expect(localStorage.getItem('trekcents.whatsNew.seen')).toBe(WHATS_NEW_ID);
    unmount();
    wrap(<WhatsNew />);
    expect(screen.queryByRole('heading', { name: "What's new in MoniSplit" })).toBeNull();
  });
  it('stays hidden when storage is blocked instead of throwing', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    wrap(<WhatsNew />);
    expect(screen.queryByRole('heading', { name: "What's new in MoniSplit" })).toBeNull();
    vi.restoreAllMocks();
  });
  it('is translated', () => {
    setLanguage('hi');
    wrap(<WhatsNew />);
    expect(screen.getByRole('heading', { name: 'MoniSplit में नया क्या है' })).toBeInTheDocument();
  });
});

describe('web Highlights tiles', () => {
  it('lists benefit tiles and leaves out ones whose feature is off', () => {
    render(<Highlights />);
    expect(screen.getAllByRole('listitem').length).toBe(5); // share + splits need flags; smartParserV2 is mocked off here
    on.set = new Set(['advancedSplits', 'smartParserV2']);
    cleanup(); render(<Highlights />);
    expect(screen.getAllByRole('listitem').length).toBe(6);
    expect(screen.queryByText(/bank connection|rated|stars|testimonial/i)).toBeNull();
  });
  it('has no accessibility violations', async () => {
    on.set = new Set(['advancedSplits', 'smartParserV2']);
    localStorage.setItem('trekcents.whatsNew.seen', 'older-release');
    const { container } = wrap(<><WhatsNew /><Highlights /></>);
    const r = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });
});

describe('web Help follows the flags', () => {
  it('shows the new topics only for enabled features', async () => {
    const user = userEvent.setup();
    wrap(<Help />);
    await user.click(screen.getByRole('button', { name: /Splitting it your way/ }));
    expect(document.getElementById('help-advanced-splits')).not.toBeNull();
    expect(document.getElementById('help-itemize')).toBeNull();
    expect(document.getElementById('help-several-payers')).toBeNull();
    await user.click(screen.getByRole('button', { name: /All topics/ }));
    await user.click(screen.getByRole('button', { name: /Handy tools/ }));
    expect(document.getElementById('help-search-filter')).not.toBeNull();
    expect(document.getElementById('help-recurring')).toBeNull();
    expect(document.getElementById('help-splitwise-import')).toBeNull();
    expect(document.getElementById('help-merchant-memory')).toBeNull(); // phone only
  });
});
