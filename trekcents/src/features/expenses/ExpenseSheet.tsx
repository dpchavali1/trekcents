import { errorMessage, rememberMessage, tr, useLanguage } from '../../i18n/index';
import { isSettlement } from '../../domain/settle';
// One expense: edit, delete (explicit confirmation, AT-036), the sync
// choices after a refusal (spec 6.2–6.3: Try again / Keep mine / Use
// latest) and the bill photo's own status (spec 9.1).
import React, { useEffect, useRef, useState } from 'react';
import { Image, Pressable, View } from 'react-native';
import { ConfirmSheet, Sheet } from '../../components/Sheet';
import { StatusBadge } from '../../components/StatusBadge';
import { Amount, Body, Button, Notice } from '../../components/ui';
import { retryReceipt } from '../../data/receipts';
import { ExpenseChangedError, type EditBase, type ExpenseView, type LocalReceipt, type OutboxRow } from '../../data/repo';
import { cloudErrorMessage } from '../../data/session';
import { CategoryPicker } from '../categories/CategoryPicker';
import { conversionText, formatMoney } from '../../i18n/money';
import type { ParticipantDoc } from '../../domain/schema';
import { useAppData } from '../app/AppData';
import { CurrencySheet } from './CurrencySheet';
import { useBillTotal } from './useBillTotal';
import { useDuplicateReceipt } from './useDuplicateReceipt';
import { seedFromExpense } from '../recurring/recurringModel';
import { entryFromExpense, paidCurrencyOf, validateEntry, type EntryContext, type EntryError, type EntryState } from './entryForm';
import { categoryLabel, ExpenseForm, payerLabelOf, splitLabelOf, type ExpenseFormHandle } from './ExpenseForm';
import { forgetItems, recallItems, rememberItems } from './itemMemory';
import { phoneItemStore } from './itemStore';
import { automaticallyShares, isSupportedShape } from '../../domain/allocate';
import { addedOnIfLate } from '../../domain/dates';
import { PhotoSheet } from './PhotoSheet';
import { PhotoZoomModal } from './PhotoZoomModal';
import { SplitSheet } from './SplitSheet';
import { PayerSheet } from './PayerSheet';
import { isEdited } from '../../domain/history';
import { LOCAL_UID, isSample } from '../../data/sample';
import { HistorySheet } from '../history/HistorySheet';
import { whenLabel, whoName, type HistoryContext } from '../history/historyModel';
import { space, radius } from '../../theme';


export function ExpenseSheet({
  view,
  ctx,
  payers,
  today,
  readOnly,
  onClose,
  onRepeat,
  onDone,
}: {
  view: ExpenseView;
  ctx: EntryContext;
  payers: readonly ParticipantDoc[];
  today: string;
  readOnly: boolean;
  onClose: () => void;
  // Set when recurring expenses are on: opens the recurring editor starting from this expense.
  onRepeat?: (seed: EntryState) => void;
  // Says what happened once the sheet closes after a save or delete (the sheet itself is gone by then).
  onDone?: (message: string) => void;
}) {
  useLanguage();
  const app = useAppData();
  const e = view.expense;
  const [mode, setMode] = useState<'view' | 'edit' | 'confirm-delete' | 'confirm-latest' | 'category' | 'photo' | 'currency' | 'split' | 'payers' | 'history'>(
    'view',
  );
  const repeatSeed = onRepeat ? seedFromExpense(e, ctx) : null;
  const [state, setState] = useState<EntryState>(() => ({ ...entryFromExpense(e, ctx), chosenCategoryId: e.categoryId }));
  // The copy the draft above was made from; saving checks nobody else changed it since.
  const baseOf = (v: ExpenseView): EditBase => ({ revision: v.serverRevision, chained: v.status !== 'SYNCED' });
  const base = useRef<EditBase>(baseOf(view));
  // Set when someone else's change arrived while editing: the revision that is now on this phone.
  const [changed, setChanged] = useState<{ revision: number | null } | null>(null);
  const [errors, setErrors] = useState<EntryError[]>([]);
  const [itemsMismatch, setItemsMismatch] = useState(false);
  const [newReceipt, setNewReceipt] = useState<LocalReceipt | null>(null);
  const duplicate = useDuplicateReceipt(e.groupId, newReceipt?.sha256, e.expenseId);
  const bill = useBillTotal(newReceipt?.localUri, paidCurrencyOf(state, ctx));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [attentionOp, setAttentionOp] = useState<OutboxRow | null>(null);
  const [photo, setPhoto] = useState<{ url: string } | null>(null);
  const [zooming, setZooming] = useState(false);
  // One operation id per edit/delete started from this sheet (AT-033).
  const opId = useRef(app.deps.uuid());
  const form = useRef<ExpenseFormHandle>(null);

  // Item rows remembered on this phone reopen "By item"; if they no longer match the saved split, the split wins.
  useEffect(() => {
    if (isSample(e.groupId) || e.splitMode !== 'EXACT') return;
    let live = true;
    const base = { ...entryFromExpense(e, ctx), chosenCategoryId: e.categoryId };
    const everyone = ctx.participants
      .filter((p) => automaticallyShares(p, base.expenseDate, ctx.accountingStartDate))
      .map((p) => p.participantId);
    void recallItems(phoneItemStore, e.expenseId, base, everyone, e.originalCurrencyCode).then((r) => {
      if (!live) return;
      setItemsMismatch(r.mismatch);
      if (r.state.itemDraft) setState((s) => (s.itemDraft ? s : { ...s, itemDraft: r.state.itemDraft }));
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [e.expenseId]);

  // The refused operation behind "Needs attention", for Try again / Use latest.
  useEffect(() => {
    if (view.status !== 'NEEDS_ATTENTION' || !app.uid) return;
    let live = true;
    app.repo.listOperations(app.uid).then((ops) => {
      if (live) setAttentionOp(ops.find((o) => o.group_id === e.groupId && o.entity_type === 'expense' && o.entity_id === e.expenseId && o.state === 'NEEDS_ATTENTION') ?? null);
    });
    return () => {
      live = false;
    };
  }, [app.repo, app.uid, e.groupId, e.expenseId, view.status, view.reason]);
  const attention = view.status === 'NEEDS_ATTENTION' ? attentionOp : null;
  // A repayment the other person has to confirm is waiting on them, not refused; resending would only find the same request.
  const receiverName = isSettlement(e) && e.explicitParticipantIds?.length === 1
    ? ctx.participants.find((p) => p.participantId === e.explicitParticipantIds![0])?.displayName : undefined;
  const awaitingConfirmation = attention?.last_error_code === 'APPROVAL_SENT' && receiverName
    ? tr("Awaiting confirmation from {0}. It counts once they confirm; discard this copy meanwhile.", [receiverName]) : null;

  async function act(work: () => Promise<unknown>, after: 'close' | 'view' = 'close', done?: string) {
    setBusy(true);
    setProblem(null);
    try {
      await work();
      app.changed();
      app.sync();
      if (after === 'close') { onClose(); if (done) onDone?.(done); }
      else setMode('view');
    } catch (err) {
      if (err instanceof ExpenseChangedError) {
        setChanged({ revision: err.revision });
        return;
      }
      // A local write failed (storage), so nothing was saved; never show the raw error text. Shown through tr().
      setProblem("Couldn't save this on the phone, so nothing changed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function saveEdit() {
    const receiptId = newReceipt?.receiptId ?? state.receiptId;
    const r = validateEntry({ ...state, receiptId }, ctx, app.deps.now());
    if (!r.ok) {
      setErrors(r.errors);
      form.current?.focus(r.first);
      return;
    }
    const uid = app.uid!;
    // An unchanged rate keeps its original entry time (spec 5.1 "stable").
    const sameRate =
      r.expense.originalCurrencyCode === e.originalCurrencyCode && r.expense.rateToGroupCurrency === e.rateToGroupCurrency;
    const expense = { ...r.expense, categorySource: r.expense.categoryId === e.categoryId ? e.categorySource : r.expense.categorySource, expenseId: e.expenseId, rateEnteredAt: sameRate ? e.rateEnteredAt : r.expense.rateEnteredAt };
    act(async () => {
      await app.repo.updateExpense(uid, expense, opId.current, newReceipt ?? undefined, base.current);
      await rememberItems(phoneItemStore, e.expenseId, state.itemDraft);
      setItemsMismatch(false);
      if (!sameRate && expense.rateSource === 'MANUAL') {
        // Only the remembered rate for next time: the edit above is already saved, so this failing must not say "nothing changed".
        try { await app.groups.setLastRate(e.groupId, expense.originalCurrencyCode, expense.rateToGroupCurrency); } catch { /* not remembered */ }
      }
    }, 'close', rememberMessage("Changes to “{0}” saved. Others see them once they upload.", [expense.description]));
  }

  // Their change wins: start the draft again from what is on this phone now.
  function startFromLatest() {
    setState({ ...entryFromExpense(e, ctx), chosenCategoryId: e.categoryId });
    setNewReceipt(null);
    setErrors([]);
    setItemsMismatch(false);
    base.current = baseOf(view);
    setChanged(null);
  }

  // Mine wins on purpose: send it against the revision that is on this phone now.
  function keepMine() {
    if (!changed) return;
    base.current = { revision: changed.revision, chained: false };
    setChanged(null);
    saveEdit();
  }

  async function pickCurrency(code: string) {
    if (code === ctx.currencyCode) return setState((s) => ({ ...s, paidCurrency: null, rateText: '' }));
    const remembered = code === e.originalCurrencyCode ? e.rateToGroupCurrency : await app.groups.lastRate(e.groupId, code);
    setState((s) => ({ ...s, paidCurrency: code, rateText: remembered ?? '' }));
  }

  async function viewPhoto() {
    setProblem(null);
    const r = await app.actions.receiptUrl(e.groupId, view.receipt!.receiptId);
    if (r.ok) setPhoto(r.value);
    else setProblem(cloudErrorMessage(r.code, r.reason));
  }

  if (mode === 'confirm-delete') {
    return (
      <ConfirmSheet
        visible
        testID="confirm-delete"
        title={tr("Delete “{0}”?", [e.description])}
        message={tr("{0} comes off everyone's balances. Others see it as deleted once it uploads.", [formatMoney(e.convertedGroupAmountMinor, ctx.currencyCode)])}
        confirmLabel={tr("Delete expense")}
        busy={busy}
        onConfirm={() => act(async () => { await app.repo.deleteExpense(app.uid!, e.groupId, e.expenseId, opId.current); await forgetItems(phoneItemStore, e.expenseId); }, 'close', rememberMessage("“{0}” deleted. Others see it as deleted once it uploads.", [e.description]))}
        onCancel={() => setMode('view')}
      >
        {problem ? <Notice tone="bad">{tr(problem)}</Notice> : null}
      </ConfirmSheet>
    );
  }
  if (mode === 'confirm-latest' && attention) {
    return (
      <ConfirmSheet
        visible
        testID="confirm-latest"
        title={tr("Use the latest version?")}
        message={tr("Your change on this phone is discarded and the version everyone else sees is kept. This can't be undone.")}
        confirmLabel={tr("Discard my change")}
        cancelLabel={tr("Keep my change")}
        busy={busy}
        onConfirm={() => act(() => app.repo.useLatest(app.uid!, attention.client_operation_id))}
        onCancel={() => setMode('view')}
      />
    );
  }

  const editing = mode !== 'view';
  const category = categoryLabel(e.categoryId, ctx.categories);
  const conflict = attention?.last_error_code === 'CONFLICT';
  const canEdit = !readOnly && !view.deleted;
  // Saved by a newer app: editing here would drop the split it chose (deleting is still safe).
  const newer = !isSupportedShape(e);
  const payer = payerLabelOf(newer ? { payerParticipantId: e.payerParticipantId } : e, ctx.participants);
  const who: HistoryContext = { me: app.uid, people: ctx.participants, currencyCode: ctx.currencyCode, categories: ctx.categories };
  const a = view.authorship;
  const lateAddedOn = addedOnIfLate(a?.createdAt, e.expenseDate, ctx.accountingStartDate, ctx.timeZone ?? 'UTC');
  // Shared groups only: a phone-only or sample trip has nobody else to account to.
  const hasHistory = !!a && a.createdByUid !== LOCAL_UID && !isSample(e.groupId) && app.cloudConfigured;

  return (
    <>
      <Sheet
        visible={mode === 'view' || mode === 'edit'}
        title={editing ? tr("Edit expense") : e.description}
        onClose={editing ? () => setMode('view') : onClose}
        closeLabel={editing ? tr("Cancel") : tr("Close")}
        testID="expense-sheet"
        footer={
          editing ? (
            <Button title={tr("Save changes")} onPress={saveEdit} busy={busy} testID="edit-save" />
          ) : canEdit ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              {newer ? null : <Button title={tr("Edit")} tone="secondary" onPress={() => setMode('edit')} style={{ flexGrow: 1, flexBasis: 120 }} testID="expense-edit" />}
              <Button title={tr("Delete")} tone="dangerQuiet" onPress={() => setMode('confirm-delete')} style={{ flexGrow: 1, flexBasis: 120 }} testID="expense-delete" />
              {repeatSeed ? <Button title={tr("Repeat monthly")} tone="secondary" onPress={() => onRepeat!(repeatSeed)} style={{ flexGrow: 1, flexBasis: 120 }} testID="expense-repeat" /> : null}
            </View>
          ) : null
        }
      >
        {problem ? <Notice tone="bad">{tr(problem)}</Notice> : null}
        {changed && editing ? (
          <Notice tone="warn" announce={tr("Someone else changed this expense while you were editing. Your changes are not saved yet.")}>
            <Body>{tr("Someone else changed this expense while you were editing. Your changes are not saved yet.")}</Body>
            <View style={{ gap: space.sm }}>
              <Button title={tr("Start again from their version")} tone="secondary" disabled={busy} onPress={startFromLatest} testID="edit-changed-latest" />
              <Button title={tr("Save mine over theirs")} tone="secondary" busy={busy} onPress={keepMine} testID="edit-changed-mine" />
            </View>
          </Notice>
        ) : null}
        {itemsMismatch && editing ?<Notice tone="warn">{tr("The saved item details no longer match how this expense is split, so the saved split is shown.")}</Notice> : null}
        {newer ? <Notice tone="warn">{tr("This expense was saved by a newer version of MoniSplit. Update MoniSplit to see or change how it is split.")}</Notice> : null}
        {editing ? (
          <ExpenseForm
            ref={form}
            state={{ ...state, receiptId: newReceipt?.receiptId ?? state.receiptId }}
            onChange={(patch) => {
              setState((s) => ({ ...s, ...patch }));
              setErrors([]);
            }}
            errors={errors}
            ctx={ctx}
            payers={payers}
            today={today}
            onChangeCategory={() => setMode('category')}
            onPickCurrency={() => setMode('currency')}
            onChangeSplit={() => setMode('split')}
            onSeveralPayers={() => setMode('payers')}
            photo={{
              bill,
              duplicate,
              attached: !!(newReceipt || state.receiptId),
              onAdd: () => setMode('photo'),
              onRemove: () => {
                setNewReceipt(null);
                setState((s) => ({ ...s, receiptId: null }));
              },
            }}
            testID="edit"
          />
        ) : (
          <>
            <Amount size="heading" testID="expense-amount">{formatMoney(e.convertedGroupAmountMinor, ctx.currencyCode)}</Amount>
            {e.rateSource === 'MANUAL' ? (
              <Body small muted testID="expense-conversion">{conversionText(e, ctx.currencyCode)}</Body>
            ) : null}
            <Body muted>{tr("Paid by {0} · {1} · {2}", [payer, e.expenseDate, category])}</Body>
            {newer ? null : <Body small muted>{tr("Split: {0}", [splitLabelOf(e, ctx.participants)])}</Body>}
            {hasHistory ? (
              <View style={{ gap: space.xs }}>
                <Body small muted testID="expense-authorship">
                  {tr('Added by {0}', [whoName(a!.createdByUid, who)])}
                  {lateAddedOn ? ` · ${tr('added {0}', [lateAddedOn])}` : ''}
                  {isEdited(a!) ? ` · ${tr('last changed by {0}, {1}', [whoName(a!.updatedByUid, who), whenLabel(Number(a!.updatedAt), app.deps.now())])}` : ''}
                </Body>
                <Button title={tr('History')} icon="clock" tone="quiet" size="sm" onPress={() => setMode('history')} testID="expense-history" />
              </View>
            ) : null}
            <StatusBadge status={view.status} />
            {view.deleted ? <Notice tone="warn">{tr("Deleted on this phone; waiting to upload.")}</Notice> : null}
            {view.status === 'NEEDS_ATTENTION' ? (
              <Notice tone="bad">
                <Body small>{awaitingConfirmation ?? (view.reason ? errorMessage(view.reason) : tr("The server did not accept this change."))}</Body>
                {attention ? (
                  <View style={{ gap: space.sm }}>
                    {attention.last_error_code === 'APPROVAL_SENT' ? null : (
                      <Button
                        title={conflict ? tr("Keep mine (send it again)") : tr("Try again")}
                        tone="secondary"
                        busy={busy}
                        onPress={() => act(() => app.repo.retryOperation(app.uid!, attention.client_operation_id, { rebase: conflict }), 'view')}
                        testID="attention-retry"
                      />
                    )}
                    <Button title={tr("Use latest")} tone="secondary" onPress={() => setMode('confirm-latest')} testID="attention-latest" />
                  </View>
                ) : null}
              </Notice>
            ) : null}
            {view.receipt ? (
              <View style={{ gap: space.sm }}>
                {view.receipt.status === 'READY' ? (
                  photo ? (
                    <>
                      <Pressable
                        accessibilityRole="imagebutton"
                        accessibilityLabel={tr("Bill photo for {0}", [e.description])}
                        accessibilityHint={tr("Opens the photo full screen so you can zoom in")}
                        onPress={() => setZooming(true)}
                        testID="photo-open"
                      >
                        <Image source={{ uri: photo.url }} style={{ width: '100%', aspectRatio: 3 / 4, borderRadius: radius.md }} resizeMode="contain" />
                      </Pressable>
                      {zooming && <PhotoZoomModal visible uri={photo.url} label={tr("Bill photo for {0}", [e.description])} onClose={() => setZooming(false)} />}
                    </>
                  ) : (
                    <Button title={tr("View bill photo")} tone="secondary" onPress={viewPhoto} testID="photo-view" />
                  )
                ) : view.receipt.status === 'FAILED' ? (
                  <Notice tone="bad">
                    <Body small>{tr("Photo failed: {0}", [view.receipt.reason ? errorMessage(view.receipt.reason) : tr('it could not be uploaded.')])}</Body>
                    {view.receipt.onThisPhone ? (
                      <Button
                        title={tr("Try the photo again")}
                        tone="secondary"
                        onPress={() => act(() => retryReceipt(app.db, app.uid!, view.receipt!.receiptId, app.deps.now()), 'view')}
                      />
                    ) : null}
                  </Notice>
                ) : (
                  <Notice tone="warn">
                    {view.receipt.onThisPhone ? tr("Photo waiting to upload from this phone.") : tr("Photo not uploaded yet by the phone that took it.")}
                  </Notice>
                )}
              </View>
            ) : null}
          </>
        )}
      </Sheet>
      <CategoryPicker
        groupId={ctx.groupId}
        visible={mode === 'category'}
        categories={ctx.categories}
        overrides={ctx.overrides}
        description={state.description}
        selectedKey={state.chosenCategoryId}
        onPick={(key) => setState((s) => ({ ...s, chosenCategoryId: key }))}
        onClose={() => setMode('edit')}
      />
      {hasHistory ? (
        <HistorySheet
          visible={mode === 'history'}
          groupId={e.groupId}
          expenseId={e.expenseId}
          title={tr('History of “{0}”', [e.description])}
          ctx={who}
          expenses={[view]}
          canRestore={false}
          onClose={() => setMode('view')}
        />
      ) : null}
      <PhotoSheet visible={mode === 'photo'} onClose={() => setMode('edit')} onAttached={setNewReceipt} />
      <CurrencySheet
        visible={mode === 'currency'}
        title={tr("Paid in which currency?")}
        selected={state.paidCurrency ?? ctx.currencyCode}
        onPick={pickCurrency}
        onClose={() => setMode('edit')}
      />
      <SplitSheet
        visible={mode === 'split'}
        state={state}
        ctx={ctx}
        people={payers}
        receiptUri={newReceipt?.localUri}
        onDone={(patch) => setState((s) => ({ ...s, ...patch }))}
        onClose={() => setMode('edit')}
      />
      <PayerSheet
        visible={mode === 'payers'}
        state={state}
        ctx={ctx}
        people={payers}
        onDone={(patch) => setState((s) => ({ ...s, ...patch }))}
        onClose={() => setMode('edit')}
      />
    </>
  );
}
