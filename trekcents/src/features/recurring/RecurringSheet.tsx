import { errorMessage, tr, useLanguage } from '../../i18n/index';
// Recurring expenses in a group (roadmap G4): each template with the dates waiting to be added. Add opens the normal
// add-expense form (the caller's onAdd); Skip, Stop and Remove are template changes saved on this phone first.
import React, { useState } from 'react';
import { View } from 'react-native';
import { ConfirmSheet, Sheet } from '../../components/Sheet';
import { StatusBadge } from '../../components/StatusBadge';
import { Body, Button, Notice } from '../../components/ui';
import type { RecurringView } from '../../data/repo';
import type { LocalDate } from '../../domain/dates';
import { MAX_RECURRING } from '../../domain/recurringCommands';
import { formatMoney } from '../../i18n/money';
import { useAppData } from '../app/AppData';
import { dateLabel } from '../format';
import { canStop, fieldsOf, skipThrough, stopAfter, templateSummary } from './recurringModel';
import { space } from '../../theme';

type Confirm = { kind: 'stop' | 'remove' | 'discard'; view: RecurringView };

export function RecurringSheet({ visible, groupId, views, today, readOnly, onAdd, onEdit, onClose }: {
  visible: boolean;
  groupId: string;
  views: readonly RecurringView[];
  today: LocalDate;
  readOnly: boolean;
  onAdd: (view: RecurringView, date: LocalDate) => void;
  onEdit: (view: RecurringView | null) => void; // null = new
  onClose: () => void;
}) {
  useLanguage();
  const app = useAppData();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  async function run(work: (uid: string) => Promise<unknown>) {
    if (busy || !app.uid) return;
    const uid = app.uid;
    setBusy(true); setProblem(null);
    try { await work(uid); app.changed(); app.sync(); setConfirm(null); }
    catch (e) { setProblem(errorMessage((e as Error).message)); }
    finally { setBusy(false); }
  }
  const skip = (v: RecurringView, date: LocalDate) =>
    run((uid) => app.repo.updateRecurring(uid, groupId, { recurring: skipThrough(fieldsOf(v.doc), date) }, app.deps.uuid()));
  function confirmed() {
    if (!confirm) return;
    const { kind, view } = confirm;
    void run((uid) => kind === 'stop' ? app.repo.updateRecurring(uid, groupId, { recurring: stopAfter(fieldsOf(view.doc), today) }, app.deps.uuid())
      : kind === 'remove' ? app.repo.updateRecurring(uid, groupId, { recurringId: view.doc.recurringId, archive: true }, app.deps.uuid())
      : app.repo.useLatest(uid, view.attentionOperationId!));
  }

  const live = views.filter((v) => v.doc.archivedAt == null).length;
  const name = confirm?.view.doc.description ?? '';
  return <>
    <Sheet visible={visible && !confirm} title={tr("Recurring expenses")} onClose={onClose} testID="recurring-sheet">
      {!views.length ? <Body small muted>{tr("Rent, subscriptions, bills: set them up once and add each one with a tap when it's due.")}</Body> : null}
      {!readOnly ? <Button title={tr("New recurring expense")} icon="plus" tone="secondary" disabled={live >= MAX_RECURRING} onPress={() => onEdit(null)} testID="recurring-new" /> : null}
      {views.map((v) => {
        const d = v.doc;
        const id = d.recurringId;
        const removed = d.archivedAt != null;
        return <View key={id} style={{ gap: space.sm, paddingVertical: space.sm }} testID={`recurring-${id}`}>
          <Body style={{ fontWeight: '700' }}>{`${d.description} · ${formatMoney(d.originalAmountMinor, d.originalCurrencyCode)}`}</Body>
          <Body small muted>{removed ? tr("Removed on this phone") : templateSummary(d, today)}</Body>
          {v.status !== 'SYNCED' ? <StatusBadge status={v.status} /> : null}
          {!readOnly && v.attentionOperationId ? <Notice tone="bad">
            <Body small>{v.reason ? errorMessage(v.reason) : tr("This change could not sync.")}</Body>
            <Button title={tr("Try again")} tone="secondary" busy={busy} onPress={() => void run((uid) => app.repo.retryOperation(uid, v.attentionOperationId!, { rebase: true }))} />
            <Button title={tr("Discard my change")} tone="secondary" onPress={() => setConfirm({ kind: 'discard', view: v })} />
          </Notice> : null}
          {v.due.map((date) => (
            <View key={date} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm }} testID={`recurring-${id}-due-${date}`}>
              <Body style={{ flexGrow: 1 }}>{tr("Due {0}", [dateLabel(date)])}</Body>
              {!readOnly ? <>
                <Button title={tr("Add")} size="sm" onPress={() => onAdd(v, date)} accessibilityLabel={tr("Add {0} for {1}", [d.description, dateLabel(date)])} testID={`recurring-${id}-add-${date}`} />
                <Button title={tr("Skip")} size="sm" tone="secondary" busy={busy} onPress={() => void skip(v, date)} accessibilityLabel={tr("Skip {0} for {1}", [d.description, dateLabel(date)])} testID={`recurring-${id}-skip-${date}`} />
              </> : null}
            </View>
          ))}
          {!readOnly && !removed && !v.attentionOperationId ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            <Button title={tr("Edit")} size="sm" tone="secondary" onPress={() => onEdit(v)} testID={`recurring-${id}-edit`} />
            {canStop(d, today) ? <Button title={tr("Stop")} size="sm" tone="secondary" onPress={() => setConfirm({ kind: 'stop', view: v })} testID={`recurring-${id}-stop`} /> : null}
            <Button title={tr("Remove")} size="sm" tone="danger" onPress={() => setConfirm({ kind: 'remove', view: v })} testID={`recurring-${id}-remove`} />
          </View> : null}
        </View>;
      })}
      {problem && !confirm ? <Notice tone="bad">{problem}</Notice> : null}
    </Sheet>
    {confirm ? <ConfirmSheet visible testID="recurring-confirm"
      title={confirm.kind === 'stop' ? tr("Stop “{0}”?", [name]) : confirm.kind === 'remove' ? tr("Remove “{0}”?", [name]) : tr("Discard this recurring change?")}
      message={confirm.kind === 'stop' ? tr("No dates after today are offered. Dates already due stay until you add or skip them. Saved expenses stay as they are.")
        : confirm.kind === 'remove' ? tr("It stops repeating and disappears for everyone. Saved expenses stay as they are.")
        : tr("Your change on this phone is discarded and the latest server version is kept.")}
      confirmLabel={confirm.kind === 'stop' ? tr("Stop repeating") : confirm.kind === 'remove' ? tr("Remove") : tr("Discard my change")}
      busy={busy}
      onCancel={() => { setConfirm(null); setProblem(null); }}
      onConfirm={confirmed}>
      {problem ? <Notice tone="bad">{problem}</Notice> : null}
    </ConfirmSheet> : null}
  </>;
}
