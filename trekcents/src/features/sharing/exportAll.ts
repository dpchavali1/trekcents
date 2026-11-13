// "Export all my data" (Settings > Data and sync): every group on this phone, archived and removed-by-owner ones too,
// as one CSV. Each group is the same section the per-group export writes (exportCsv), one after the other with a
// blank row between them; expense rows already carry the Group column and each section starts with its Group ID row.
import type { AppData } from '../app/AppData';
import { exportCsv } from './exportModel';

export type AllGroupsExport = { csv: string; exported: string[]; skipped: string[] };

export async function allGroupsCsv(a: Pick<AppData, 'groups' | 'repo' | 'deps'>, uid: string): Promise<AllGroupsExport> {
  const list = await a.groups.shareGroups(uid);
  const operations = await a.repo.listOperations(uid);
  const sections: string[] = []; const exported: string[] = []; const skipped: string[] = [];
  for (const g of list) {
    try {
      const raw = await a.groups.groupDetail(uid, g.groupId);
      if (!raw) throw new Error('missing');
      const expenses = await a.repo.listExpenses(uid, g.groupId);
      const categoryContext = await a.repo.categoryContext(uid, g.groupId);
      sections.push(exportCsv({
        detail: { groupId: raw.groupId, group: raw.group, participants: raw.participants }, expenses, operations,
        categories: new Map(categoryContext.categories.map((c) => [c.categoryId, c.label])), asOf: a.deps.now(), sample: false,
      }).replace(/^﻿/, ''));
      exported.push(g.name);
    } catch {
      // One unreadable group doesn't stop the rest; the person is told which ones were left out.
      skipped.push(g.name);
    }
  }
  return { csv: sections.length ? '﻿' + sections.join('\r\n') : '', exported, skipped };
}
