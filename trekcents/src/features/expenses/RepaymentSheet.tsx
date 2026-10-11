import { errorMessage, tr, useLanguage } from '../../i18n/index';
// One recorded repayment: who paid whom, how much and when, with a confirmed delete. Repayments are not edited:
// a mistaken one is deleted and recorded again (Activity can restore a deleted one).
import React, { useRef, useState } from 'react';
import { ConfirmSheet, Sheet } from '../../components/Sheet';
import { Body, Button, Heading, Notice } from '../../components/ui';
import type { ExpenseView } from '../../data/repo';
import type { ParticipantDoc } from '../../domain/schema';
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
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const opId = useRef(app.deps.uuid());
  const name = (id?: string) => participants.find((p) => p.participantId === id)?.displayName ?? '?';
  const money = formatMoney(e.convertedGroupAmountMinor, currencyCode);
  const what = tr("{0} paid {1}", [name(e.payerParticipantId), name(e.explicitParticipantIds?.[0])]);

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
  return (
    <Sheet visible title={tr("Payment")} onClose={onClose} testID="repayment-sheet">
      <Heading level={2}>{what}</Heading>
      <Heading level={1}>{money}</Heading>
      <Body muted>{dayLabel(e.expenseDate, today)}</Body>
      {e.description && e.description !== tr("Repayment") ? <Body>{e.description}</Body> : null}
      {view.deleted ? <Notice tone="warn">{tr("Deleted on this phone; waiting to upload.")}</Notice> : null}
      {!readOnly && !view.deleted ? <Button title={tr("Delete payment")} tone="secondary" onPress={() => setConfirm(true)} testID="repayment-delete" /> : null}
    </Sheet>
  );
}
