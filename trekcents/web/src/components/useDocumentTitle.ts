import { useEffect } from 'react';

/** Sets "<page> · MoniSplit" (just "MoniSplit" for an empty page name); null leaves the title to a child route. */
export function useDocumentTitle(page: string | null) {
  useEffect(() => {
    if (page === null) return;
    document.title = page ? `${page} · MoniSplit` : 'MoniSplit';
  }, [page]);
}
