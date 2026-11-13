import { errorMessage, tr, useLanguage } from '../../i18n/index';
// One recorded repayment: who paid whom, how much and when, with a confirmed delete. Repayments are not edited:
// a mistaken one is deleted and recorded again (Activity can restore a deleted one).
import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { ConfirmSheet, Sheet } from '../../components/Sheet';
import { Amount, Body, Button, Notice } from '../../components/ui';
import type { ExpenseView, OutboxRow } from '../../data/repo';
import { StatusBadge } from '../../components/StatusBadge';
import type { ParticipantDoc } from '../../domain/schema';
import { space } from '../../theme';
import { formatMoney } from '../../i18n/money';
import { useAppData } from '../app/AppData';
import { dayLabel } from '../format';

export function RepaymentSheet({
  view, participants, currencyCode, today, readOnly, onClose,
}: {
  view: ExpenseView;
  participants: readonly ParticipantDoc[];
  currencyCode: string;
  today: string;
  readOnly: boolean;
  onClose: () => void;
}) {
  useLanguage();
  const app = useAppData();
  const e = view.expense;
  const [confirm, setConfirm] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [attentionOp, setAttention] = useState<OutboxRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const opId = useRef(app.deps.uuid());
  const name = (id?: string) => participants.find((p) => p.participantId === id)?.displayName ?? '?';
  const money = formatMoney(e.convertedGroupAmountMinor, currencyCode);
  const what = tr("{0} paid {1}", [name(e.payerParticipantId), name(e.explicitParticipantIds?.[0])]);
  const attention = view.status === 'NEEDS_ATTENTION' && attentionOp?.group_id === e.groupId && attentionOp.entity_id === e.expenseId ? attentionOp : null;
  useEffect(() => {
    let live = true;
    if (view.status !== 'NEEDS_ATTENTION' || !app.uid) return;
    void app.repo.listOperations(app.uid).then(ops => {
      if (live) setAttention(ops.find(o => o.group_id === e.groupId && o.entity_type === 'expense' && o.entity_id === e.expenseId && o.state === 'NEEDS_ATTENTION') ?? null);
    });
    return () => { live = false; };
  }, [app.repo, app.uid, e.groupId, e.expenseId, view.status, view.reason]);

  async function resolve(work: () => Promise<unknown>) {
    setBusy(true); setProblem(null);
    try { await work(); app.changed(); app.sync(); onClose(); }
    catch (err) { setProblem(errorMessage((err as Error).message)); }
    finally { setBusy(false); }
  }

  async function remove() {
    if (!app.uid) return;
    setBusy(true); setProblem(null);
    try {
      await app.repo.deleteExpense(app.uid, e.groupId, e.expenseId, opId.current);
      app.changed(); app.sync(); onClose();
    } catch (err) {
      setProblem(errorMessage((err as Error).message));
    } finally { setBusy(false); }
  }

  if (confirm) {
    return (
      <ConfirmSheet
        visible testID="confirm-delete-repayment" busy={busy}
        title={tr("Delete this payment?")}
        message={tr("“{0}, {1}” comes off the balances, so the amount is owed again. Others see it as deleted once it uploads.", [what, money])}
        confirmLabel={tr("Delete payment")}
        onConfirm={() => void remove()}
        onCancel={() => setConfirm(false)}
      >
        {problem ? <Notice tone="bad">{problem}</Notice> : null}
      </ConfirmSheet>
    );
  }
  if (discard && attention) return <ConfirmSheet visible testID="discard-repayment" busy={busy}
    title={tr("Use the latest version?")} message={tr("Your change on this phone is discarded and the version everyone else sees is kept. This can't be undone.")}
    confirmLabel={tr("Discard my change")} onConfirm={() => void resolve(() => app.repo.useLatest(app.uid!, attention.client_operation_id))}
    onCancel={() => setDiscard(false)} />;
  return (
    <Sheet visible title={tr("Payment")} onClose={onClose} testID="repayment-sheet">
      {/* ui.md #11: the amount leads (as in the expense sheet); who paid whom is a plain line, date and status share a row. */}
      <Body style={{ fontWeight: '600' }}>{what}</Body>
      <Amount size="heading" testID="repayment-amount">{money}</Amount>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm }}>
        <Body muted>{dayLabel(e.expenseDate, today)}</Body>
        <StatusBadge status={view.status} />
      </View>
      {e.description && e.description !== tr("Repayment") ? <Body>{e.description}</Body> : null}
      {view.status === 'NEEDS_ATTENTION' ? <Notice tone={attention?.last_error_code === 'APPROVAL_SENT' ? 'warn' : 'bad'}>
        <Body>{view.reason ? errorMessage(view.reason) : tr("The server did not accept this change.")}</Body>
        {attention && !readOnly ? <>
          {attention.last_error_code !== 'APPROVAL_SENT' ? <Button title={tr("Try again")} tone="secondary" busy={busy}
            onPress={() => void resolve(() => app.repo.retryOperation(app.uid!, attention.client_operation_id, { rebase: true }))} testID="repayment-retry" /> : null}
          <Button title={tr("Use latest")} tone="secondary" onPress={() => setDiscard(true)} testID="repayment-latest" />
        </> : null}
      </Notice> : null}
      {view.deleted ? <Notice tone="warn">{tr("Deleted on this phone; waiting to upload.")}</Notice> : null}
      {!readOnly && !view.deleted ? <Button title={tr("Delete payment")} tone="dangerQuiet" onPress={() => setConfirm(true)} testID="repayment-delete" /> : null}
    </Sheet>
  );
}
