// /verify hands the Cloudflare token to the app (docs/TURNSTILE_PLAN.md step 3).
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../src/i18n';
import { Verify, appRedirectUrl } from '../src/routes/Verify';

type Opts = { callback: (t: string) => void; 'error-callback': () => void };
let opts: Opts;
const turnstile = { render: vi.fn((_el: HTMLElement, o: Opts) => { opts = o; return 'w1'; }), reset: vi.fn(), remove: vi.fn() };
beforeEach(() => { setLanguage('en'); vi.clearAllMocks(); (window as unknown as { turnstile?: unknown }).turnstile = turnstile; });
afterEach(() => { delete (window as unknown as { turnstile?: unknown }).turnstile; });

describe('/verify', () => {
  it('redirects to the app with the token, encoded, and offers a manual link', async () => {
    const go = vi.fn();
    render(<Verify go={go} />);
    await vi.waitFor(() => expect(turnstile.render).toHaveBeenCalled());
    expect(go).not.toHaveBeenCalled();
    opts.callback('a+b/c=');
    await vi.waitFor(() => expect(go).toHaveBeenCalledWith('monisplit://turnstile?token=a%2Bb%2Fc%3D'));
    expect(screen.getByRole('link', { name: 'Open the MoniSplit app' })).toHaveAttribute('href', appRedirectUrl('a+b/c='));
    expect(document.querySelector('meta[name="robots"][content="noindex"]')).not.toBeNull();
  });

  it('says so when the check cannot load, and never redirects', async () => {
    const go = vi.fn();
    render(<Verify go={go} />);
    await vi.waitFor(() => expect(turnstile.render).toHaveBeenCalled());
    opts['error-callback']();
    expect(await screen.findByRole('status')).toHaveTextContent("The check couldn't load");
    expect(go).not.toHaveBeenCalled();
  });
});
