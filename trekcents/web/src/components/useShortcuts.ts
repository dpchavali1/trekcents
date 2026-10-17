import { useEffect, useRef } from 'react';

/** True when a key press belongs to something else: a text field, a dialog, a menu, or a modified chord. */
export function shortcutIgnored(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return true;
  const el = e.target instanceof Element ? e.target : null;
  return !!el?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="dialog"], dialog[open], details[open]');
}

/** Single-key page shortcuts (for example `/` and `n`). Keys are matched case-insensitively. */
export function useShortcuts(keys: Record<string, () => void>) {
  const latest = useRef(keys);
  latest.current = keys;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const run = latest.current[e.key.toLowerCase()];
      if (!run || shortcutIgnored(e)) return;
      e.preventDefault(); run();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}
