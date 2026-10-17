import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useShortcuts } from '../src/components/useShortcuts';

const press = (key: string, target: Element = document.body, init: KeyboardEventInit = {}) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));

describe('useShortcuts', () => {
  afterEach(() => { document.body.innerHTML = ''; });
  it('runs the handler for a bare key, case-insensitively', () => {
    const n = vi.fn();
    renderHook(() => useShortcuts({ n }));
    press('n'); press('N');
    expect(n).toHaveBeenCalledTimes(2);
  });
  it('ignores keys typed into fields, dialogs and menus', () => {
    const slash = vi.fn();
    renderHook(() => useShortcuts({ '/': slash }));
    document.body.innerHTML = '<input id="i"><textarea id="t"></textarea><div role="dialog"><button id="b"></button></div><details open><summary id="s"></summary></details>';
    for (const id of ['i', 't', 'b', 's']) press('/', document.getElementById(id)!);
    expect(slash).not.toHaveBeenCalled();
  });
  it('ignores modified chords and unknown keys', () => {
    const n = vi.fn();
    renderHook(() => useShortcuts({ n }));
    press('n', document.body, { metaKey: true }); press('n', document.body, { ctrlKey: true }); press('x');
    expect(n).not.toHaveBeenCalled();
  });
  it('stops listening on unmount and always uses the latest handler', () => {
    const a = vi.fn(), b = vi.fn();
    const { rerender, unmount } = renderHook(({ fn }) => useShortcuts({ n: fn }), { initialProps: { fn: a } });
    rerender({ fn: b }); press('n');
    expect(a).not.toHaveBeenCalled(); expect(b).toHaveBeenCalledOnce();
    unmount(); press('n');
    expect(b).toHaveBeenCalledOnce();
  });
});
