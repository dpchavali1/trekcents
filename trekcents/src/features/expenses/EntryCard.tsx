import { rememberMessage, errorMessage, tr, useLanguage } from '../../i18n/index';
// "Add an expense" composer. Save stays
// available; a tap with problems shows them inline and focuses the first
// one (spec 2.5). Saved means saved on this phone, never "synced" (AT-044).
import React, { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { View } from 'react-native';
import { Body, Button, Notice } from '../../components/ui';
import { ConfirmSheet, Sheet } from '../../components/Sheet';
import { newExpenseDraftIds, type ExpenseInput, type ExpenseView, type LocalReceipt } from '../../data/repo';
import { reportDiagnostic, reportShareEvent } from '../../data/diagnostics';
import { CategoryPicker } from '../categories/CategoryPicker';
import { CategorySuggestion } from '../categories/CategorySuggestion';
import { builtInCategories } from '../../domain/categories';
import { formatMoney } from '../../i18n/money';
import { quickPicks } from '../../domain/quickpicks';
import type { ParticipantDoc } from '../../domain/schema';
import { useAppData } from '../app/AppData';
import { CurrencySheet } from './CurrencySheet';
import { clearDraft, loadDraft, phoneDraftStore, saveDraft } from './entryDraft';
import type { ItemStore } from './itemMemory';
import { rememberItems } from './itemMemory';
import { phoneItemStore } from './itemStore';
import { finalTotalOf, useBillTotal } from './useBillTotal';
import { useBillItems } from './useBillItems';
import { computeDraft } from './itemizeForm';
import { isEnabled } from '../../config/features';
import { automaticallyShares } from '../../domain/allocate';
import { parseAmountToMinor } from '../../domain/money';
import { useDuplicateReceipt } from './useDuplicateReceipt';
import { useDuplicateExpense } from './useDuplicateExpense';
import { emptyEntry, fieldsTouchedBy, paidCurrencyOf, validateEntry, type EntryContext, type EntryError, type EntryState } from './entryForm';
import { ExpenseForm, quickPickText, type ExpenseFormHandle } from './ExpenseForm';
import { SplitSheet } from './SplitSheet';
import { PayerSheet } from './PayerSheet';
import { PhotoSheet } from './PhotoSheet';
import { PickSheet } from './PickSheet';
import { ScanResult } from './ScanResult';
import { space } from '../../theme';


export function EntryCard({
  ctx,
  payers,
  expenses,
  today,
  initialPayerId,
  visible = true,
  onClose,
  initialState,
  assumedCurrency,
  uncertain,
  initialReceipt = null,
  title,
  notice,
  onSaved,
  onReceiptDiscarded,
  autoSubmit = false,
  expenseId,
  startScan = false,
  draftKey,
  draftStore = phoneDraftStore,
}: {
  ctx: EntryContext;
  payers: readonly ParticipantDoc[];
  expenses: readonly ExpenseView[];
  today: string;
  initialPayerId: string | null;
  visible?: boolean;
  onClose?: () => void;
  initialState?: Partial<EntryState>;
  /** Currency guessed from a bare "$"; Add stays disabled until the user confirms or changes it. */
  assumedCurrency?: string;
  /** Fields read from a screenshot that deserve a second look (see ExpenseForm). */
  uncertain?: ComponentProps<typeof ExpenseForm>['uncertain'];
  initialReceipt?: LocalReceipt | null;
  title?: string;
  notice?: string;
  onSaved?: (expense: ExpenseInput) => void;
  onReceiptDiscarded?: (receipt: LocalReceipt) => void;
  /** One-tap review: save once on open through the normal validation. If anything is wrong the form just stays open with the errors. */
  autoSubmit?: boolean;
  /** A recurring occurrence: its deterministic id, so two members adding it collide instead of duplicating. */
  expenseId?: string;
  /** Opens on the Scan bill sheet (Home > Capture > Scan bill). */
  startScan?: boolean;
  /** Keeps the unsaved entry on this phone under this key (the group id), so closing or leaving never loses it. Only
   *  for a plain Add expense: prefilled cards (shared items, recurring) have their own source to come back to. */
  draftKey?: string;
  draftStore?: ItemStore;
}) {
  useLanguage();
  const app = useAppData();
  const initial = () => ({ ...emptyEntry(today, initialPayerId), ...initialState });
  const [state, setState] = useState<EntryState>(initial);
  const [errors, setErrors] = useState<EntryError[]>([]);
  const [receipt, setReceipt] = useState<LocalReceipt | null>(initialReceipt);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false); // state lags a render; this stops a second tap starting a second save
  const [saved, setSaved] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'none' | 'category' | 'more' | 'scan' | 'currency' | 'split' | 'payers'>('none');
  // Opened from Capture > Scan bill: present the scan sheet once, when this card's own modal reports it is up
  // (Sheet onShow). A nested modal that is already "visible" when its parent opens is never shown on Android.
  const scanOffered = useRef(false);
  const offerScan = () => {
    if (!startScan || scanOffered.current) return;
    scanOffered.current = true;
    setSheet('scan');
  };
  // Once the sheet is up: the scan sheet when asked for, else the amount, so a plain Add expense starts at the keyboard
  // (ux H3). Not over an entry kept from earlier, a prefilled amount, or a card that saves itself on open.
  const onShow = () => {
    if (startScan) return offerScan();
    if (autoSubmit || fromEarlier || state.amountText) return;
    form.current?.focus('amount');
  };
  // A scanned bill waiting for "keep the photo?"; not part of the expense until attached.
  const [scan, setScan] = useState<LocalReceipt | null>(null);
  // The scanned photo as picked: the total is read from it, not from the copy compressed for storage.
  const [scanSource, setScanSource] = useState<string | null>(null);
  // The scanned amount the user chose to use, for scan_added_expense: saved unedited is Scan bill's success.
  const scanUsed = useRef<{ minor: number; currency: string } | null>(null);
  // What the user just chose after a scan, so the choice is visible once the card goes away.
  const [scanDone, setScanDone] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [currencyConfirmed, setCurrencyConfirmed] = useState(!assumedCurrency);
  // One id pair per draft: a double tap or retry can't mint a second expense (AT-033).
  const draft = useRef(expenseId ? { ...newExpenseDraftIds(app.deps), expenseId } : newExpenseDraftIds(app.deps));
  const form = useRef<ExpenseFormHandle>(null);
  const duplicate = useDuplicateReceipt(ctx.groupId, receipt?.sha256);
  const possibleDuplicate = useDuplicateExpense(ctx.groupId, state, ctx, expenseId);
  const bill = useBillTotal(receipt?.localUri, paidCurrencyOf(state, ctx));
  const scanBill = useBillTotal(scan ? scanSource ?? scan.localUri : undefined, paidCurrencyOf(state, ctx), true);
  // The bill's items, to tick the shared ones; only looked for once a total was read.
  const scanItems = useBillItems(
    scan ? scanSource ?? scan.localUri : undefined,
    scanBill && !scanBill.checking && scanBill.minor !== null ? scanBill.lines : undefined,
    scanBill?.minor ?? null,
    paidCurrencyOf(state, ctx),
  );
  const [clean, setClean] = useState<EntryState>(initial);
  const dirty = !!receipt || !!scan ||JSON.stringify(state) !== JSON.stringify(clean);
  // An entry kept from earlier (or left open on close): said at the top, with its own way out.
  const [fromEarlier, setFromEarlier] = useState<{ hadPhoto: boolean } | null>(null);
  const [draftLoaded, setDraftLoaded] = useState(!draftKey);
  const typed = useRef(false);
  const close = () => {
    if (busy) return;
    if (dirty && draftKey) {
      // Kept, not lost: it is still here (and on the phone) next time.
      setFromEarlier((f) => f ?? { hadPhoto: false });
      onClose?.();
    } else if (dirty) setConfirmDiscard(true);
    else onClose?.();
  };

  useEffect(() => {
    if (!draftKey) return;
    let live = true;
    const blank = JSON.stringify(clean);
    void loadDraft(draftStore, draftKey).then((d) => {
      if (!live) return;
      // Typing that beat the load wins; the stored copy is then overwritten by it.
      if (d && JSON.stringify(d.state) !== blank && !typed.current) {
        setState(d.state);
        setFromEarlier({ hadPhoto: d.hadPhoto });
      }
      setDraftLoaded(true);
    });
    return () => { live = false; };
    // Once per card: the key is the group, and the card is remounted for another group.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const formDirty = JSON.stringify(state) !== JSON.stringify(clean);
  // A restored draft whose photo was lost keeps saying so when rewritten, so a second restore
  // (before saving or discarding) still warns. Matches the notice below (hadPhoto && !receipt).
  const photoMissing = !!fromEarlier?.hadPhoto;
  useEffect(() => {
    if (!draftKey || !draftLoaded) return;
    if (formDirty) void saveDraft(draftStore, draftKey, state, !!receipt || photoMissing, app.deps.now());
    else void clearDraft(draftStore, draftKey);
  }, [draftKey, draftStore, draftLoaded, formDirty, state, receipt, photoMissing, app.deps]);
  const discard = () => {
    setState(clean);
    if (receipt) onReceiptDiscarded?.(receipt);
    if (scan) onReceiptDiscarded?.(scan);
    setReceipt(null);
    setScan(null);
    scanUsed.current = null; // the card stays mounted: a later, unrelated save must not count as a scan
    setErrors([]);
    setSaveError(null);
    setConfirmDiscard(false);
    setFromEarlier(null);
    onClose?.();
  };

  const picks = useMemo(
    () =>
      quickPicks(
        expenses.filter((v) => !v.deleted).map((v, i) => ({ description: v.expense.description, categoryId: v.expense.categoryId, recency: i })),
        ctx.categories ?? builtInCategories(),
      ),
    [expenses, ctx.categories],
  );

  const change = (patch: Partial<EntryState>) => {
    typed.current = true;
    setState((s) => ({ ...s, ...patch }));
    setSaved(null);
    // Fixing a field clears its message; others stay until the next tap.
    const touched = fieldsTouchedBy(patch);
    setErrors((es) => es.filter((e) => !touched.includes(e.field)));
  };

  // Pre-fill the last rate used in this group for that currency (spec 5.1).
  async function pickCurrency(code: string) {
    setCurrencyConfirmed(true);
    if (code === ctx.currencyCode) return change({ paidCurrency: null, rateText: '' });
    const remembered = await app.groups.lastRate(ctx.groupId, code);
    change({ paidCurrency: code, rateText: remembered ?? '' });
  }

  const autoSubmitted = useRef(false);
  useEffect(() => {
    if (!autoSubmit || autoSubmitted.current) return;
    autoSubmitted.current = true;
    void save();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save() {
    if (!app.uid || busy || saving.current) return;
    setSaveError(null);
    const r = validateEntry({ ...state, receiptId: receipt?.receiptId ?? null }, ctx, app.deps.now());
    if (!r.ok) {
      setErrors(r.errors);
      form.current?.focus(r.first);
      return;
    }
    setErrors([]);
    saving.current = true;
    setBusy(true);
    try {
      const expense = { ...r.expense, expenseId: draft.current.expenseId };
      const used = scanUsed.current;
      await app.repo.addExpense(app.uid, expense, draft.current.clientOperationId, receipt ?? undefined);
      if (state.itemDraft) await rememberItems(phoneItemStore, expense.expenseId, state.itemDraft);
      try {
        await app.groups.setLastPayer(app.uid, ctx.groupId, expense.payerParticipantId);
        if (expense.rateSource === 'MANUAL') {
          await app.groups.setLastRate(ctx.groupId, expense.originalCurrencyCode, expense.rateToGroupCurrency);
        }
      } catch (error) {
        reportDiagnostic('expense_preferences_failed', error);
      }
      if (used) {
        const edited = expense.originalAmountMinor !== used.minor || expense.originalCurrencyCode !== used.currency;
        reportShareEvent('scan_added_expense', { sourceKind: 'IMAGE', amountEdited: edited ? 'YES' : 'NO' });
      }
      scanUsed.current = null;
      setFromEarlier(null);
      // Short when the group's feed is reaching the server; the "uploads when you're online" clause only when it is not (ux H4).
      const offline = app.feedHealth.getGroup(ctx.groupId).failed;
      const added = [expense.description, formatMoney(expense.convertedGroupAmountMinor, ctx.currencyCode)];
      setSaved(offline
        ? rememberMessage("Added “{0}”, {1}. Saved on this phone; it uploads when you're online.", added)
        : rememberMessage("Added “{0}”, {1}.", added));
      draft.current = newExpenseDraftIds(app.deps);
      setReceipt(null);
      if (scan) onReceiptDiscarded?.(scan);
      setScan(null);
      setScanDone(null);
      // Keep payer (the largest, after several), date and currency: the next expense is usually alike.
      const next = { ...emptyEntry(state.expenseDate, expense.payerParticipantId), paidCurrency: state.paidCurrency, rateText: state.rateText };
      setClean(next);
      setState(next);
      app.changed();
      app.sync();
      onSaved?.(expense);
    } catch (e) {
      setSaveError(rememberMessage("Couldn't save on this phone: {0}. Nothing was added.", [errorMessage((e as Error).message)]));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <>
    <Sheet
      visible={visible && !confirmDiscard}
      title={title ?? tr("Add an expense")}
      onClose={close}
      testID="entry-sheet"
      onShow={onShow}
      // Save stays on screen however far the form scrolls, with what happened to the last tap right above it. Right
      // after a save it is "Add another" and "Done" instead (ux H4); typing in the cleared form brings Add expense back.
      footer={
        <>
          {saveError ? <Notice tone="bad">{tr(saveError)}</Notice> : null}
          {saved ? (
            <>
              <View testID="entry-saved"><Notice tone="good" announce={tr(saved)}>{tr(saved)}</Notice></View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                <View style={{ flexGrow: 1, flexBasis: 140 }}>
                  <Button title={tr("Add another")} icon="plus" tone="secondary" onPress={() => { setSaved(null); form.current?.focus('amount'); }} testID="entry-add-another" />
                </View>
                <View style={{ flexGrow: 1, flexBasis: 140 }}>
                  <Button title={tr("Done")} onPress={close} testID="entry-done" />
                </View>
              </View>
            </>
          ) : (
            <Button title={tr("Add expense")} icon="plus" onPress={save} busy={busy} disabled={!currencyConfirmed} testID="entry-save" />
          )}
        </>
      }
    >
      {notice ? <Notice tone="warn">{notice}</Notice> : null}
      {fromEarlier && formDirty ? (
        <View testID="entry-draft-restored"><Notice tone="info">
          <Body small>{tr("Your unsaved expense from earlier is still here. Add it, or discard it.")}</Body>
          {fromEarlier.hadPhoto && !receipt ? <Body small>{tr("The bill photo wasn't kept with the draft. Add it again if you need it.")}</Body> : null}
          <Button title={tr("Discard draft")} tone="quiet" size="sm" onPress={() => setConfirmDiscard(true)} testID="entry-draft-discard" />
        </Notice></View>
      ) : null}
      {assumedCurrency && !currencyConfirmed ? (
        // Above the amount it qualifies; Add expense stays disabled until it is answered.
        <View style={{ gap: 10 }}>
          <Notice tone="warn">{tr("We assumed US dollars ($). Check the currency before adding.")}</Notice>
          <Button title={tr("Currency is correct")} tone="secondary" onPress={() => setCurrencyConfirmed(true)} testID="entry-confirm-currency" />
          <Button title={tr("Change currency")} tone="quiet" onPress={() => setSheet('currency')} testID="entry-change-currency" />
        </View>
      ) : null}
      <ExpenseForm
        ref={form}
        state={state}
        onChange={change}
        errors={errors}
        ctx={ctx}
        payers={payers}
        today={today}
        uncertain={uncertain}
        possibleDuplicate={possibleDuplicate}
        quickPicks={{ visible: picks.visible, moreCount: picks.more.length, onMore: () => setSheet('more') }}
        onChangeCategory={() => setSheet('category')}
        onPickCurrency={() => setSheet('currency')}
        onChangeSplit={() => setSheet('split')}
        onSeveralPayers={() => setSheet('payers')}
        photo={{ bill, duplicate, attached: !!receipt, onAdd: () => setSheet('scan'), onScan: () => setSheet('scan'),
          scanResult: scan && scanBill ? (
            <ScanResult
              check={scanBill}
              currency={paidCurrencyOf(state, ctx)}
              items={scanItems}
              onItemize={isEnabled('advancedSplits') && isEnabled('receiptItemization') ? (itemDraft, amountText, total) => {
                // Keeps the photo and splits by item with every item shared by everyone, already valid if the
                // sheet is closed; the user then changes only the items someone had alone.
                reportShareEvent('scan_kept', { sourceKind: 'IMAGE', finalTotal: finalTotalOf(scanBill) });
                const used = parseAmountToMinor(amountText, paidCurrencyOf(state, ctx));
                scanUsed.current = used.ok ? { minor: used.value, currency: paidCurrencyOf(state, ctx) } : null;
                const everyone = payers.filter((p) => automaticallyShares(p, state.expenseDate, ctx.accountingStartDate)).map((p) => p.participantId);
                const r = computeDraft(itemDraft, everyone, paidCurrencyOf(state, ctx));
                change(r.ok ? { ...r.patch, itemDraft } : { amountText });
                if (receipt) onReceiptDiscarded?.(receipt);
                setReceipt(scan);
                setScan(null);
                setScanDone(tr("Amount set to {0} and bill photo attached. Now pick who had each item.", [total]));
                setSheet('split');
              } : undefined}
              onChoose={(amountText, keep, total) => {
                reportShareEvent(keep ? 'scan_kept' : 'scan_discarded', { sourceKind: 'IMAGE', finalTotal: finalTotalOf(scanBill) });
                // The amount used: the bill total, or the ticked items' share of it.
                const used = amountText ? parseAmountToMinor(amountText, paidCurrencyOf(state, ctx)) : null;
                scanUsed.current = used?.ok ? { minor: used.value, currency: paidCurrencyOf(state, ctx) } : null;
                if (amountText) change({ amountText });
                if (keep) {
                  if (receipt) onReceiptDiscarded?.(receipt);
                  setReceipt(scan);
                } else {
                  onReceiptDiscarded?.(scan);
                }
                setScan(null);
                setScanDone(amountText && total
                  ? keep ? tr("Amount set to {0} and bill photo attached.", [total]) : tr("Amount set to {0}. Photo not kept.", [total])
                  : keep ? tr("Bill photo attached.") : tr("Photo discarded."));
              }}
            />
          ) : scanDone ? <Notice tone="good">{scanDone}</Notice> : undefined,
          onRemove: () => {
          if (receipt) onReceiptDiscarded?.(receipt);
          setReceipt(null);
        } }}
      />
      <CategorySuggestion description={state.description} chosenCategoryId={state.chosenCategoryId} ctx={ctx} onPick={(id) => change({ chosenCategoryId: id })} />

      <CategoryPicker
        groupId={ctx.groupId}
        visible={sheet === 'category'}
        categories={ctx.categories}
        overrides={ctx.overrides}
        description={state.description}
        selectedKey={state.chosenCategoryId}
        onPick={(key) => change({ chosenCategoryId: key })}
        onClose={() => setSheet('none')}
        testID="category-sheet"
      />
      <PickSheet
        visible={sheet === 'more'}
        title={tr("More suggestions")}
        options={picks.more.map((q) => ({ key: q.categoryId, label: quickPickText(q) }))}
        onPick={(key) => {
          const q = picks.more.find((m) => m.categoryId === key);
          if (q) change({ description: quickPickText(q), chosenCategoryId: q.categoryId });
        }}
        onClose={() => setSheet('none')}
        testID="more-sheet"
      />
      <PhotoSheet scan visible={sheet === 'scan'} onClose={() => setSheet('none')} onAttached={(next, sourceUri) => {
        if (scan) onReceiptDiscarded?.(scan);
        setScanDone(null);
        setScanSource(sourceUri);
        setScan(next);
      }} />
      <CurrencySheet
        visible={sheet === 'currency'}
        title={tr("Paid in which currency?")}
        note={tr("Totals stay in {0}. You'll type the rate next.", [ctx.currencyCode])}
        selected={state.paidCurrency ?? ctx.currencyCode}
        onPick={pickCurrency}
        onClose={() => setSheet('none')}
      />
      <SplitSheet visible={sheet === 'split'} state={state} ctx={ctx} people={payers} receiptUri={receipt?.localUri} onDone={change} onClose={() => setSheet('none')} />
      <PayerSheet visible={sheet === 'payers'} state={state} ctx={ctx} people={payers} onDone={change} onClose={() => setSheet('none')} />
    </Sheet>
    <ConfirmSheet
      visible={visible && confirmDiscard}
      title={tr("Discard this expense draft?")}
      message={tr("Your unsaved expense details will be lost.")}
      confirmLabel={tr("Discard draft")}
      cancelLabel={tr("Keep editing")}
      onConfirm={discard}
      onCancel={() => setConfirmDiscard(false)}
      testID="discard-entry"
    />
    </>
  );
}
