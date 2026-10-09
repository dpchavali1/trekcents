import { useEffect, type RefObject } from 'react';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * Makes an inline dialog behave as a modal: the rest of the page is inert, Tab/Shift+Tab cycle inside it, Escape closes it,
 * and focus returns to whatever opened it (or to <main> if that control is gone).
 */
export function useDialog(ref: RefObject<HTMLElement | null>, onClose: () => void) {
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const siblings = Array.from(dialog.parentElement?.children ?? []).filter((el) => el !== dialog && !el.hasAttribute('inert'));
    siblings.forEach((el) => el.setAttribute('inert', ''));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); onClose(); return; }
      if (e.key !== 'Tab') return;
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) { e.preventDefault(); return; }
      const first = items[0], last = items[items.length - 1];
      const active = document.activeElement;
      if (!dialog.contains(active)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && (active === first || active === dialog.querySelector('[tabindex="-1"]'))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      siblings.forEach((el) => el.removeAttribute('inert'));
      if (opener?.isConnected) opener.focus(); else document.getElementById('main')?.focus();
    };
    // onClose is read at event time through the latest render's closure only when it changes identity; keep the trap stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref]);
}
