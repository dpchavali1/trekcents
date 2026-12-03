import { useEffect, useRef } from 'react';

// Public by design (it ships in the page); the secret lives only in the Worker. docs/TURNSTILE_PLAN.md.
export const TURNSTILE_SITE_KEY = '0x4AAAAAAGePwIe0iOQYH5F5';
const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface TurnstileApi {
  render: (el: HTMLElement, opts: { sitekey: string; callback: (token: string) => void; 'error-callback': () => void; 'expired-callback': () => void; 'timeout-callback'?: () => void }) => string;
  reset: (id?: string) => void;
  remove: (id?: string) => void;
}
declare global { interface Window { turnstile?: TurnstileApi } }

let loading: Promise<TurnstileApi> | null = null;
/** Loads Cloudflare's script once. Rejects when it is blocked or offline, so the page can carry on without a token. */
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SCRIPT_SRC; s.async = true;
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile missing')));
    s.onerror = () => { loading = null; s.remove(); reject(new Error('turnstile blocked')); };
    document.head.appendChild(s);
  });
  return loading;
}

export interface TurnstileHandle { reset: () => void }

/**
 * Cloudflare human check (managed mode: invisible unless Cloudflare wants more). `onToken(token)` fires when a fresh
 * single-use token is ready; `onToken(null)` when it expired, failed, or could not load. A null never blocks by itself:
 * the Worker decides whether a missing token is acceptable (TURNSTILE_ENFORCE), and says why when it is not.
 * `handle.current.reset()` after every use: a token works once.
 */
export function Turnstile({ onToken, handle }: { onToken: (token: string | null) => void; handle?: { current: TurnstileHandle | null } }) {
  const box = useRef<HTMLDivElement>(null);
  const cb = useRef(onToken);
  cb.current = onToken;
  useEffect(() => {
    let widget: string | undefined;
    let api: TurnstileApi | undefined;
    let live = true;
    loadTurnstile().then((t) => {
      if (!live || !box.current) return;
      api = t;
      widget = t.render(box.current, {
        sitekey: TURNSTILE_SITE_KEY,
        callback: (token) => cb.current(token),
        'error-callback': () => cb.current(null),
        'expired-callback': () => cb.current(null),
        'timeout-callback': () => cb.current(null),
      });
      if (handle) handle.current = { reset: () => { if (widget !== undefined) t.reset(widget); } };
    }, () => cb.current(null));
    return () => {
      live = false;
      if (handle) handle.current = null;
      if (api && widget !== undefined) api.remove(widget);
    };
  }, [handle]);
  return <div ref={box} data-testid="turnstile" />;
}
