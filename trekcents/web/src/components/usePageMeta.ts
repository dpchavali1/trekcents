import { useEffect } from 'react';
import { MONISPLIT_COPY } from '../../../src/brand';

const ORIGIN = 'https://monisplit.com';

// Pages search engines may index, with their description. Every other app path (signed-in pages, invites,
// "Page not found") gets noindex: the Worker answers any path with index.html and a 200, so without it Google
// would index empty shells and soft 404s. Keep in step with public/sitemap.xml.
export const PUBLIC_PAGES: Record<string, string> = {
  '/': `${MONISPLIT_COPY.promise} Share a payment, screenshot or receipt. MoniSplit prepares the expense, and you decide what gets added.`,
  '/help': 'MoniSplit help: groups, adding expenses from payments and receipts, splitting, settling up, and your data.',
};

function setTag(selector: string, create: () => HTMLElement, attr: string, value: string | null) {
  let el = document.head.querySelector<HTMLElement>(selector);
  if (value === null) { el?.remove(); return; }
  if (!el) { el = create(); document.head.appendChild(el); }
  el.setAttribute(attr, value);
}

/** Sets the canonical link, description and robots tag for the current path. */
export function usePageMeta(pathname: string) {
  useEffect(() => {
    const description = PUBLIC_PAGES[pathname];
    const isPublic = description !== undefined;
    setTag('link[rel="canonical"]', () => Object.assign(document.createElement('link'), { rel: 'canonical' }), 'href', isPublic ? ORIGIN + pathname : null);
    setTag('meta[name="robots"]', () => Object.assign(document.createElement('meta'), { name: 'robots' }), 'content', isPublic ? null : 'noindex');
    if (isPublic) setTag('meta[name="description"]', () => Object.assign(document.createElement('meta'), { name: 'description' }), 'content', description);
  }, [pathname]);
}
