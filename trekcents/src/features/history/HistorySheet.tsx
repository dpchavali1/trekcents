import { tr, useLanguage } from '../../i18n/index';
// History of one expense, or the group's activity: who added, changed, deleted or restored what, and when.
// Read live from the server's audit log (online only). A deleted expense can be restored from here.
import React, { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Notice } from '../../components/ui';
import { SETTLEMENT_CATEGORY } from '../../domain/categories';
import type { HistoryEntry, HistoryPage } from '../../domain/history';
import type { ExpenseView } from '../../data/repo';
import { cloudErrorMessage, type CloudResult } from '../../data/session';
import { useTheme, space } from '../../theme';
import { useAppData } from '../app/AppData';
import { changeLines, headline, whenLabel, type HistoryContext } from './historyModel';

interface Props {
  visible: boolean;
  groupId: string;
  expenseId?: string; // one expense; omitted for the whole group's activity
  title: string;
  ctx: HistoryContext;
  expenses: readonly ExpenseView[];
  canRestore: boolean;
  onClose: () => void;
}

// Mounted only while open, so every opening starts from a fresh first page.
export function HistorySheet(props: Props) {
  return props.visible ? <HistoryBody {...props} /> : null;
}

function HistoryBody({ groupId, expenseId, title, ctx, expenses, canRestore, onClose }: Props) {
  useLanguage();
  const app = useAppData();
  const t = useTheme();
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fetchPage = useCallback((beforeId?: number) => app.actions.history(groupId, { expenseId, beforeId }), [app.actions, groupId, expenseId]);
  const apply = useCallback((r: CloudResult<HistoryPage>, append: boolean) => {
    if (!r.ok) return setProblem(cloudErrorMessage(r.code, r.reason));
    setProblem(null);
    setEntries((cur) => (append && cur ? [...cur, ...r.value.entries] : r.value.entries));
    setHasMore(r.value.hasMore);
  }, []);

  useEffect(() => {
    let live = true;
    void fetchPage().then((r) => live && apply(r, false));
    return () => {
      live = false;
    };
  }, [fetchPage, apply]);

  async function more() {
    setBusy(true);
    apply(await fetchPage(entries?.[entries.length - 1]?.id), true);
    setBusy(false);
  }

  // Only the newest delete of an expense that is still deleted at exactly that version can be undone.
  const restorable = (e: HistoryEntry) => {
    if (!canRestore || e.type !== 'EXPENSE_DELETED') return false;
    const v = expenses.find((x) => x.expense.expenseId === e.expenseId);
    return !!v && v.deleted && v.status === 'SYNCED' && v.serverRevision === e.after?.revision;
  };

  async function restore(e: HistoryEntry) {
    setBusy(true);
    setProblem(null);
    setSent(null);
    const r = await app.actions.restoreExpense(groupId, e.expenseId, e.after!.revision!);
    setBusy(false);
    // The server filed a request instead of restoring: nothing changes until the others agree.
    if (!r.ok && r.code === 'APPROVAL_REQUIRED') {
      const ex = expenses.find((x) => x.expense.expenseId === e.expenseId)?.expense;
      const receiver = ex?.categoryId === SETTLEMENT_CATEGORY ? ctx.people.find((p) => p.participantId === ex.explicitParticipantIds?.[0])?.displayName : undefined;
      return setSent(receiver ? tr('Sent for approval. This payment will be restored once {0} confirms.', [receiver]) : tr('Sent for approval. It will be restored once everyone agrees.'));
    }
    if (!r.ok) return setProblem(cloudErrorMessage(r.code, r.reason));
    app.changed();
    apply(await fetchPage(), false);
  }

  const now = app.deps.now();
  return (
    <Sheet visible title={title} onClose={onClose} testID="history-sheet">
      {sent ? <Notice tone="info">{sent}</Notice> : null}
      {problem ? <Notice tone="bad">{problem}</Notice> : null}
      {entries === null && !problem ? <Body muted>{tr('Loading history…')}</Body> : null}
      {entries?.length === 0 ? <Body muted>{tr('Nothing has happened here yet.')}</Body> : null}
      {entries?.map((e) => {
        const fallback = expenses.find((x) => x.expense.expenseId === e.expenseId)?.expense.description;
        return (
          <View key={e.id} style={{ gap: space.xs, paddingVertical: space.sm, borderBottomWidth: 1, borderBottomColor: t.line }} testID={`history-${e.id}`}>
            <Body style={{ fontWeight: '700' }}>{headline(e, ctx, fallback)}</Body>
            <Body small muted>{whenLabel(e.at, now)}</Body>
            {changeLines(e, ctx).map((line) => <Body key={line} small>{line}</Body>)}
            {restorable(e) ? (
              <Button title={tr('Restore expense')} tone="secondary" size="sm" busy={busy} onPress={() => restore(e)} testID={`history-restore-${e.expenseId}`} />
            ) : null}
          </View>
        );
      })}
      {hasMore ? (
        <Button title={tr('Show older')} tone="quiet" busy={busy} onPress={more} testID="history-more" />
      ) : null}
      <Body small muted>{tr('Everyone in the group can see this history. It can’t be edited or deleted.')}</Body>
    </Sheet>
  );
}
