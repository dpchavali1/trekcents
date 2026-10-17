import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useDialog } from '../components/useDialog';
import { PINNED_CURRENCIES, allCurrencyCodes } from '../../../src/domain/currencies';
import { BUILT_IN_CATEGORIES, SETTLEMENT_CATEGORY, type Category } from '../../../src/domain/categories';
import type { ExpenseDoc } from '../../../src/domain/schema';
import { conversionPreview, emptyEntry, entryErrorMessage, entryFromExpense, lateInSplit, listNames, paidCurrencyOf, payerRemainderText, preJoinKey, shareRemainderText, validateEntry, type EntryContext, type EntryState } from '../../../src/features/expenses/entryForm';
import { summarizeShares } from '../../../src/features/expenses/shareSplit';
import { isEnabled } from '../../../src/config/features';
import { useFeatures } from '../useFeatures';
import { parseAmountToMinor } from '../../../src/domain/money';
import { effectiveFrom, isShareMode, type ShareMode } from '../../../src/domain/allocate';
import { computeDraft, emptyItemDraft, itemizeErrorText, newItemRow, type ItemDraft } from '../../../src/features/expenses/itemizeForm';
import { formatMoney } from '../../../src/domain/money';
import { compareDates, todayIn } from '../../../src/domain/dates';
import type { ApiError } from '../auth/api';
import { newId } from '../groups/api';
import { requestExpenseChange } from '../groups/membership';
import { createExpense, deleteExpense, fields, updateExpense } from '../groups/mutations';
import type { GroupSnapshot } from '../groups/store';
import { t } from '../i18n';
import { ReceiptError, processReceipt, receiptProblemMessage, type Processed } from '../receipts/process';
import { readReceiptLines } from '../receipts/ocr';
import { findDuplicateReceipt } from '../../../src/domain/receiptDuplicate';
import { findReceiptTotal } from '../../../src/domain/receiptTotal';
import { ReceiptTotalCheck } from './ReceiptTotalCheck';
import { holdForApproval, uploadReceipt } from '../receipts/upload';
import { forgetItems, recallItems, rememberItems } from '../../../src/features/expenses/itemMemory';
import { browserItemStore } from './itemStore';
import { ItemizeFields } from './ItemizeFields';

const CURRENCIES = [...PINNED_CURRENCIES, ...allCurrencyCodes().filter((c) => !(PINNED_CURRENCIES as readonly string[]).includes(c))];

const SERVER_MESSAGES: Record<string, string> = {
  ROLE_FORBIDDEN: 'Your role in this group does not allow this.',
  ACCESS_REVOKED: 'Your access to this group was removed.',
  ACCESS_DENIED: 'Your access to this group was removed.',
  EXPENSE_DELETED: 'This expense was deleted by someone else.',
  PAYER_BEFORE_JOIN: 'The payer had not joined by this date.',
  CATEGORY_ARCHIVED: 'That category was archived. Pick another one.',
  RATE_LIMITED: 'Too many requests. Wait a moment and try again.',
  OPERATION_REUSED: 'Something changed while sending. Press Save again.',
  BALANCE_NOT_ZERO: 'The balance must be zero first. Settle up, transfer or write it off.',
  PENDING_REQUESTS: 'A request is already open for this person.',
  APPROVAL_REQUIRED: 'This group needs everyone affected to agree first.',
  UNLINKED_CONSENT_REQUIRED: "Someone this affects hasn't joined the group, and nobody can agree for them. Invite them to join first.",
  OWNER_MUST_TRANSFER: 'Transfer ownership to someone else first.',
  OWNERLESS_CONFIRMATION_REQUIRED: "You're the only owner of a group. Hand it to someone else first, or confirm it can go on with no owner.",
  GROUP_OWNERLESS: 'This group has no owner, and nobody can take it over.',
  ACCOUNT_CHANGED: 'You signed in to a different account in another tab. Nothing was changed.',
  REQUEST_CLOSED: 'That request is no longer active.',
  NOT_ELIGIBLE: 'You cannot do this right now.',
};
/** What to say when the server filed a request instead of saving: nothing is recorded until the receiver (or everyone affected) agrees. */
export const awaitingMessage = (receiver?: string) => receiver ? t('Waiting for {0} to confirm. It is not recorded yet.', [receiver]) : t('Waiting for confirmation. It is not recorded yet.');
export const serverMessage = (e: unknown) => t(SERVER_MESSAGES[(e as ApiError | null)?.code ?? ''] ?? 'Could not save. Check your connection and try again.');

type Conflict = { revision: number; doc: ExpenseDoc };

/** Add (expense === null) or edit. "Saved" is only claimed after the server acknowledges. */
export function ExpenseDialog({ groupId, snap, uid, expense, canDelete, onDone, onCancel, initial, newExpenseId, title }: {
  groupId: string; snap: GroupSnapshot; uid: string; expense: ExpenseDoc | null; canDelete: boolean; onDone: (msg: string, requestId?: string) => void; onCancel: () => void;
  /** A recurring occurrence: the form starts from the template, saves under its deterministic id (two people adding it collide), and the heading says which. */
  initial?: EntryState; newExpenseId?: string; title?: string;
}) {
  const g = snap.group!;
  const categories: Category[] = useMemo(() => [
    ...BUILT_IN_CATEGORIES.map((c) => ({ categoryId: c.id, label: c.label, isBuiltIn: true })),
    ...snap.categories.filter((c) => !c.isBuiltIn).map((c) => ({ categoryId: c.categoryId, label: c.label, isBuiltIn: false, archived: !!c.archivedAt })),
  ], [snap.categories]);
  const ctx: EntryContext = useMemo(() => ({ groupId, currencyCode: g.groupCurrencyCode, accountingStartDate: g.accountingStartDate, participants: snap.participants, categories }), [groupId, g, snap.participants, categories]);
  const mine = snap.participants.find((p) => p.claimedByUid === uid)?.participantId ?? null;

  const isPayment = expense?.categoryId === SETTLEMENT_CATEGORY;
  const receiverName = isPayment ? snap.participants.find((p) => p.participantId === expense?.explicitParticipantIds?.[0])?.displayName : undefined;
  const [form, setForm] = useState<EntryState>(() => expense ? entryFromExpense(expense as never, ctx) : initial ?? emptyEntry(todayIn(g.accountingTimeZone), mine));
  const [revision, setRevision] = useState(expense?.revision ?? 0);
  const [errors, setErrors] = useState<string[]>([]);
  const [itemsMismatch, setItemsMismatch] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  busyRef.current = busy;
  const [photo, setPhoto] = useState<{ receiptId: string; processed: Processed; name: string } | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  // On-device read of the bill; re-evaluated against the typed amount, never re-run. Not persisted.
  const [bill, setBill] = useState<{ receiptId: string; checking: boolean; lines: string[] | null; dismissed: boolean } | null>(null);
  const billFor = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const box = useRef<HTMLElement>(null);
  // While a save is in flight the form is frozen and cannot be dismissed: edits made then would never be sent.
  useDialog(box, () => { if (!busyRef.current) onCancel(); });
  // One operationId per distinct submission: reused on retry (and a double click), renewed when the content changes.
  const op = useRef<string | null>(null);
  const createdExpenseId = useRef<string | null>(null);
  // A create that answers CONFLICT means an earlier, unacknowledged attempt of this same sheet landed. Later saves update it.
  const createLanded = useRef(false);
  const submittedAt = useRef(0);
  // The request-for-approval twin of the save/delete in flight; used only if the server answers APPROVAL_REQUIRED.
  const pendingChange = useRef<(() => Promise<unknown>) | null>(null);
  useEffect(() => heading.current?.focus(), []);
  const patch = (p: Partial<EntryState>) => { if (busyRef.current) return; op.current = null; setForm((f) => ({ ...f, ...p })); };

  const code = paidCurrencyOf(form, ctx);
  const preview = conversionPreview(form, ctx);
  const late = lateInSplit(form, ctx);
  const key = preJoinKey(form, ctx);
  const sharing = snap.participants.filter((p) => p.isActive && !p.leftDate);
  // Amounts, percentages and shares are behind advancedSplits; an expense already saved that way stays editable.
  useFeatures();
  const advanced = isEnabled('advancedSplits') || (!!expense && isShareMode(expense.splitMode));
  const choice = form.itemDraft ? 'ITEMS' : form.shareMode ?? (form.splitIds ? 'SOME' : 'EVERYONE');
  // "By item" makes an EXACT split from item rows (offered with advancedSplits + receiptItemization; item rows already open stay editable). "Everyone" on a row means people who had joined by the date.
  const everyone = sharing.filter((p) => compareDates(effectiveFrom(p, g.accountingStartDate), form.expenseDate) <= 0).map((p) => p.participantId);
  const itemized = form.itemDraft ? computeDraft(form.itemDraft, everyone, code) : null;
  // The amount and shares follow the rows as they are typed; Save computes them once more for the current date and currency.
  // Item rows remembered in this browser reopen "By item"; if they no longer match the saved split, the split wins.
  useEffect(() => {
    if (!expense || expense.splitMode !== 'EXACT') return;
    let live = true;
    void recallItems(browserItemStore, expense.expenseId, form, everyone, paidCurrencyOf(form, ctx)).then((r) => {
      if (!live) return;
      setItemsMismatch(r.mismatch);
      if (r.state.itemDraft) setForm((f) => (f.itemDraft ? f : { ...f, itemDraft: r.state.itemDraft }));
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expense?.expenseId]);
  const setItems = (d: ItemDraft) => {
    const r = computeDraft(d, everyone, code);
    patch({ itemDraft: d, ...(r.ok ? r.patch : { shareMode: 'EXACT', shareTexts: {}, splitIds: null }) });
  };
  const amount = parseAmountToMinor(form.amountText, code);
  const shares = form.shareMode ? summarizeShares(form.shareMode, form.shareTexts, amount.ok ? amount.value : null, code) : null;
  // Several payers needs advancedSplits and its own switch (like the phone); an expense already paid that way stays editable.
  const severalPayers = (isEnabled('advancedSplits') && isEnabled('multiplePayers')) || !!expense?.payerContributions || !!form.payerTexts;
  const payments = form.payerTexts ? summarizeShares('EXACT', form.payerTexts, amount.ok ? amount.value : null, code) : null;
  // The one payer chosen so far starts with the whole amount.
  const choosePayer = (v: string) => v === 'SEVERAL'
    ? patch({ payerTexts: form.payerTexts ?? (form.payerId ? { [form.payerId]: form.amountText } : {}) })
    : patch({ payerId: v || null, payerTexts: null });
  const chooseSplit = (c: string) => {
    if (c === 'ITEMS') return setItems({ ...emptyItemDraft(), items: [newItemRow()] });
    if (c === 'EVERYONE') return patch({ splitIds: null, shareMode: null, shareTexts: {}, itemDraft: null });
    if (c === 'SOME') return patch({ splitIds: form.splitIds ?? sharing.map((p) => p.participantId), shareMode: null, shareTexts: {}, itemDraft: null });
    // Shares start at 1 each for whoever the split had; amounts and percentages start blank.
    const named = form.splitIds ?? sharing.map((p) => p.participantId);
    patch({ shareMode: c as ShareMode, shareTexts: c === 'WEIGHTED' ? Object.fromEntries(named.map((id) => [id, '1'])) : {}, itemDraft: null });
  };

  // Same photo bytes already on another live expense in this group (this browser's snapshot only).
  const dupOf = (sha256: string) => findDuplicateReceipt(sha256, snap.receipts, snap.expenses, expense?.expenseId);

  async function pick(file: File | undefined) {
    if (!file || busyRef.current) return;
    busyRef.current = true; setBusy(true);
    setPhotoError(null);
    try {
      const processed = await processReceipt(file);
      // A new photo is a new receipt id; the expense must name it before bytes can be sent.
      const receiptId = newId();
      setPhoto({ receiptId, processed, name: file.name }); op.current = null;
      billFor.current = receiptId;
      setBill({ receiptId, checking: true, lines: null, dismissed: false });
      void readReceiptLines(processed.blob).then((lines) => {
        if (billFor.current !== receiptId) return; // replaced or removed meanwhile
        setBill({ receiptId, checking: false, lines, dismissed: false });
      });
    } catch (e) { setPhotoError(t(receiptProblemMessage[e instanceof ReceiptError ? e.problem : 'UNREADABLE'])); }
    finally { busyRef.current = false; setBusy(false); }
  }

  async function run(fn: (operationId: string) => Promise<unknown>, done: string, after?: () => void) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setFailure(null);
    op.current ??= newId();
    try { await fn(op.current); op.current = null; after?.(); onDone(done); }
    catch (e) {
      const err = e as ApiError;
      if (err?.code === 'APPROVAL_REQUIRED' && err.requestId) {
        // The server already filed the request: it is not saved, and sending it again would only find the same one.
        op.current = null; onDone(awaitingMessage(receiverName), err.requestId); return;
      }
      if (err?.code === 'APPROVAL_REQUIRED' && expense) {
        // The group asks everyone affected first: send the same change as a request instead.
        try {
          const sent = await (pendingChange.current ?? (() => Promise.reject(e)))() as { requestId?: string } | null;
          // The expense does not name this receipt yet: keep the bytes until the approved request does.
          if (photo && sent?.requestId) holdForApproval({ groupId, expenseId: expense.expenseId, receiptId: photo.receiptId, requestId: sent.requestId, processed: photo.processed });
          op.current = null; onDone(isPayment ? awaitingMessage(receiverName) : t('Sent for approval. Everyone affected will be asked.'), sent?.requestId); }
        catch (e2) { setFailure(serverMessage(e2)); }
        finally { setBusy(false); }
        return;
      }
      if (err?.code === 'CONFLICT' && err.server) { if (!expense) createLanded.current = true; setConflict(err.server as Conflict); op.current = null; }
      else setFailure(err?.code === 'PAYER_BEFORE_JOIN' && err.date ? t('The payer had not joined by {0}.', [err.date]) : serverMessage(e));
    } finally { busyRef.current = false; setBusy(false); }
  }

  function submit(ev: FormEvent, expectedRevision = revision) {
    ev.preventDefault();
    if (busyRef.current) return;
    if (!op.current) submittedAt.current = Date.now();
    if (itemized && !itemized.ok) { setErrors([itemizeErrorText(itemized, form.itemDraft!)!]); return; }
    const entry = itemized?.ok ? { ...form, ...itemized.patch } : form;
    const r = validateEntry(photo ? { ...entry, receiptId: photo.receiptId } : entry, ctx, submittedAt.current);
    if (!r.ok) { setErrors(r.errors.map((x) => entryErrorMessage(x, ctx))); return; }
    setErrors([]);
    const expenseId = expense?.expenseId ?? newExpenseId ?? (createdExpenseId.current ??= newId());
    // The upload starts only after the server has the expense naming this receipt; a failed upload never undoes the save.
    const after = () => {
      void rememberItems(browserItemStore, expenseId, form.itemDraft);
      if (photo) void uploadReceipt(groupId, expenseId, photo.receiptId, photo.processed);
    };
    pendingChange.current = expense ? () => requestExpenseChange(groupId, 'update', expenseId, expectedRevision, fields({ ...r.expense, expenseId })) : null;
    void run((operationId) => expense || createLanded.current
      ? updateExpense(operationId, groupId, expectedRevision, { ...r.expense, expenseId } as never)
      : createExpense(operationId, groupId, { ...r.expense, expenseId } as never), t('Saved'), after);
  }

  const yours = (ev: FormEvent) => { if (conflict) { setRevision(conflict.revision); const c = conflict; setConflict(null); submit(ev, c.revision); } };

  return (
    <section ref={box} className="card stack full" role="dialog" aria-modal="true" aria-labelledby="expense-title" aria-busy={busy}>
      <h2 id="expense-title" tabIndex={-1} ref={heading}>{title ?? (expense ? t('Edit expense') : t('Add expense'))}</h2>
      {conflict && (
        <div role="alertdialog" aria-labelledby="conflict-title" className="stack">
          <h3 id="conflict-title">{t('Someone else changed this expense')}</h3>
          <p>{t('Latest: {0}, {1}', [conflict.doc.description, formatMoney(conflict.doc.convertedGroupAmountMinor, g.groupCurrencyCode)])}</p>
          <button type="button" className="btn secondary" disabled={busy} onClick={() => onDone(t('Showing the latest version'))}>{t('Use the latest')}</button>
          <button type="button" className="btn" disabled={busy} onClick={yours}>{t('Keep mine')}</button>
        </div>
      )}
      {errors.length > 0 && <div role="alert" className="error"><ul className="list">{errors.map((m) => <li key={m}>{m}</li>)}</ul></div>}
      {failure && <p role="alert" className="error">{failure}</p>}
      <form className="stack full" onSubmit={submit} noValidate>
        <fieldset className="stack full form-fields" disabled={busy}>
        <label className="field">{t('Amount')}
          <input inputMode="decimal" value={itemized?.ok ? itemized.patch.amountText : form.amountText} readOnly={!!form.itemDraft} onChange={(e) => patch({ amountText: e.target.value })} />
          {form.itemDraft && <small>{t('The amount is the total of the items.')}</small>}
          {photo && bill && bill.receiptId === photo.receiptId && !bill.dismissed && (() => {
            const shown = parseAmountToMinor(itemized?.ok ? itemized.patch.amountText : form.amountText, code);
            return <ReceiptTotalCheck checking={bill.checking} billMinor={bill.lines ? findReceiptTotal(bill.lines, code)?.amountMinor ?? null : null} typedMinor={shown.ok ? shown.value : null} code={code} canUse={!form.itemDraft}
              onUse={(amountText) => { patch({ amountText }); setBill({ ...bill, dismissed: true }); }} onKeep={() => setBill({ ...bill, dismissed: true })} />;
          })()}
        </label>
        <label className="field">{t('Currency')}
          <select value={code} onChange={(e) => patch({ paidCurrency: e.target.value === g.groupCurrencyCode ? null : e.target.value })}>
            {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        {code !== g.groupCurrencyCode && (
          <label className="field">{t('1 {0} equals how many {1}?', [code, g.groupCurrencyCode])}
            <input inputMode="decimal" value={form.rateText} onChange={(e) => patch({ rateText: e.target.value })} />
            {preview && <small>{preview}</small>}
          </label>
        )}
        <label className="field">{t('Description')}
          <input maxLength={100} value={form.description} onChange={(e) => patch({ description: e.target.value })} />
        </label>
        <label className="field">{t('Paid by')}
          <select value={form.payerTexts ? 'SEVERAL' : form.payerId ?? ''} onChange={(e) => choosePayer(e.target.value)}>
            <option value="">{t('Choose…')}</option>
            {sharing.map((p) => <option key={p.participantId} value={p.participantId}>{p.displayName}</option>)}
            {severalPayers && <option value="SEVERAL">{t('Several people')}</option>}
          </select>
        </label>
        {form.payerTexts && (
          <fieldset className="stack">
            <legend>{t('Type what each person paid, in {0}. Leave anyone out with 0.', [code])}</legend>
            {sharing.map((p) => (
              <label key={p.participantId} className="field">{t('{0} paid ({1})', [p.displayName, code])}
                <input inputMode="decimal" placeholder="0" value={form.payerTexts![p.participantId] ?? ''}
                  onChange={(e) => patch({ payerTexts: { ...form.payerTexts, [p.participantId]: e.target.value } })} />
              </label>
            ))}
            {payments && payments.remaining !== null && <p aria-live="polite">{payerRemainderText(payments.remaining, code)}</p>}
            {payments && payments.bad.length > 0 && <p aria-live="polite">{t('Check the amount {0} paid.', [listNames(payments.bad.map((id) => sharing.find((p) => p.participantId === id)?.displayName ?? ''))])}</p>}
          </fieldset>
        )}
        <label className="field">{t('Date')}
          <input type="date" value={form.expenseDate} onChange={(e) => patch({ expenseDate: e.target.value })} />
        </label>
        <fieldset className="stack">
          <legend>{t('Split between')}</legend>
          {advanced ? (
            <select aria-label={t('Split between')} value={choice} onChange={(e) => chooseSplit(e.target.value)}>
              <option value="EVERYONE">{t('Everyone sharing on this date')}</option>
              <option value="SOME">{t('Only some people')}</option>
              <option value="EXACT">{t('By amount')}</option>
              <option value="PERCENT">{t('By percentage')}</option>
              <option value="WEIGHTED">{t('By shares')}</option>
              {((isEnabled('advancedSplits') && isEnabled('receiptItemization')) || !!form.itemDraft) && <option value="ITEMS">{t('By item')}</option>}
            </select>
          ) : (
            <label><input type="checkbox" checked={form.splitIds === null} onChange={(e) => chooseSplit(e.target.checked ? 'EVERYONE' : 'SOME')} /> {t('Everyone sharing on this date')}</label>
          )}
          {itemsMismatch && !form.itemDraft && <p role="status"><small>{t('The saved item details no longer match how this expense is split, so the saved split is shown.')}</small></p>}
          {form.itemDraft && itemized && <ItemizeFields draft={form.itemDraft} onChange={setItems} result={itemized} people={sharing} code={code} />}
          {form.shareMode && !form.itemDraft && sharing.map((p) => (
            <label key={p.participantId} className="field">{form.shareMode === 'PERCENT' ? t('{0} (%)', [p.displayName]) : form.shareMode === 'EXACT' ? `${p.displayName} (${code})` : p.displayName}
              <input inputMode={form.shareMode === 'WEIGHTED' ? 'numeric' : 'decimal'} placeholder="0" value={form.shareTexts[p.participantId] ?? ''}
                onChange={(e) => patch({ shareTexts: { ...form.shareTexts, [p.participantId]: e.target.value } })} />
            </label>
          ))}
          {shares && !form.itemDraft && form.shareMode !== 'WEIGHTED' && shares.remaining !== null && (
            <p aria-live="polite">{shareRemainderText(form.shareMode as 'EXACT' | 'PERCENT', shares.remaining, code)}</p>
          )}
          {!form.shareMode && form.splitIds && sharing.map((p) => (
            <label key={p.participantId}><input type="checkbox" checked={form.splitIds!.includes(p.participantId)}
              onChange={(e) => patch({ splitIds: e.target.checked ? [...form.splitIds!, p.participantId] : form.splitIds!.filter((i) => i !== p.participantId) })} /> {p.displayName}</label>
          ))}
          {late.length > 0 && key && (
            <label><input type="checkbox" checked={form.preJoinOk === key} onChange={(e) => patch({ preJoinOk: e.target.checked ? key : null })} /> {t('Include people who had not joined by this date anyway')}</label>
          )}
        </fieldset>
        <label className="field">{t('Category')}
          <select value={form.chosenCategoryId ?? ''} onChange={(e) => patch({ chosenCategoryId: e.target.value || null })}>
            <option value="">{t('Automatic')}</option>
            {categories.filter((c) => !c.archived).map((c) => <option key={c.categoryId} value={c.categoryId}>{c.label}</option>)}
          </select>
        </label>
        <fieldset className="stack">
          <legend>{t('Receipt photo')}</legend>
          {photo && dupOf(photo.processed.sha256) && <p role="status">{t('This photo is already on “{0}”.', [dupOf(photo.processed.sha256)!.description])}</p>}
          {photo ? <p>{t('Photo ready: {0}', [photo.name])}</p> : form.receiptId && <p>{t('This expense has a photo.')}</p>}
          <label className="field">{t('Add or replace photo')}
            <input type="file" accept="image/*" capture="environment" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          {photoError && <p role="alert" className="error">{photoError}</p>}
          {(photo || form.receiptId) && <button type="button" className="btn secondary" onClick={() => { billFor.current = null; setBill(null); setPhoto(null); patch({ receiptId: null }); }}>{t('Remove photo')}</button>}
        </fieldset>
        <button className="btn" type="submit" disabled={busy || !!conflict}>{t('Save')}</button>
        <button className="btn secondary" type="button" disabled={busy} onClick={onCancel}>{t('Cancel')}</button>
        </fieldset>
      </form>
      {expense && canDelete && (confirmDelete ? (
        <div className="stack">
          <p>{t('Delete this expense? You can restore it afterwards.')}</p>
          <button className="btn danger" type="button" disabled={busy} onClick={() => { pendingChange.current = () => requestExpenseChange(groupId, 'delete', expense.expenseId, revision); void run((operationId) => deleteExpense(operationId, groupId, expense.expenseId, revision), t('Deleted'), () => { void forgetItems(browserItemStore, expense.expenseId); }); }}>{t('Delete')}</button>
          <button className="btn secondary" type="button" disabled={busy} onClick={() => setConfirmDelete(false)}>{t('Keep it')}</button>
        </div>
      ) : <button className="btn secondary danger" type="button" disabled={busy} onClick={() => setConfirmDelete(true)}>{t('Delete expense')}</button>)}
    </section>
  );
}
