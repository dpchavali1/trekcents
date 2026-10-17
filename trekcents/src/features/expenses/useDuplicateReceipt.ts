// Warn-only: the attached photo's bytes already sit on another live expense in this group.
import { useEffect, useState } from 'react';
import type { ExpenseView } from '../../data/repo';
import { useAppData } from '../app/AppData';

export function useDuplicateReceipt(groupId: string, sha256: string | undefined, exceptExpenseId?: string): { description: string } | null {
  const app = useAppData();
  const [found, setFound] = useState<{ sha256: string; description: string } | null>(null);
  useEffect(() => {
    if (!sha256 || !app.uid) return;
    let live = true;
    void (async () => {
      const views: ExpenseView[] = await app.repo.listExpenses(app.uid!, groupId);
      const hit = await app.repo.duplicateReceipt(groupId, sha256, views, exceptExpenseId);
      if (live) setFound(hit ? { sha256, description: hit.description } : null);
    })().catch(() => undefined); // best-effort; a failed lookup just shows no warning
    return () => { live = false; };
  }, [app, groupId, sha256, exceptExpenseId]);
  return sha256 && found?.sha256 === sha256 ? { description: found.description } : null;
}
