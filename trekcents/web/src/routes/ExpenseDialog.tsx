import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useDialog } from '../components/useDialog';
import { PINNED_CURRENCIES, allCurrencyCodes } from '../../../src/domain/currencies';
import { BUILT_IN_CATEGORIES, SETTLEMENT_CATEGORY, type Category } from '../../../src/domain/categories';
import type { ExpenseDoc } from '../../../src/domain/schema';
import { conversionPreview, emptyEntry, entryErrorMessage, type EntryError, entryFromExpense, lateInSplit, listNames, paidCurrencyOf, payerRemainderText, preJoinKey, shareRemainderText, validateEntry, type EntryContext, type EntryState } from '../../../src/features/expenses/entryForm';
import { summarizeShares } from '../../../src/features/expenses/shareSplit';
import { isEnabled } from '../../../src/config/features';
import { useFeatures } from '../useFeatures';
import { parseAmountToMinor } from '../../../src/domain/money';
import { recurringSeedOf, type RecurringSeed } from '../../../src/domain/recurringSeed';
import { findPossibleDuplicate } from '../../../src/domain/duplicateExpense';
import { automaticallyShares, editorParticipants, isShareMode, type ShareMode } from '../../../src/domain/allocate';
import { computeDraft, emptyItemDraft, itemizeErrorText, newItemRow, type ItemDraft } from '../../../src/features/expenses/itemizeForm';
import { formatMoney } from '../../../src/domain/money';
import { todayIn } from '../../../src/domain/dates';
import { accountSnapshot, isCurrentAccount, type AccountSnapshot, type ApiError } from '../auth/api';
import { cloudErrorMessage, reasonMessage } from '../../../src/data/session';
import { newId } from '../groups/api';
import { requestExpenseChange } from '../groups/membership';
import { createExpense, deleteExpense, fields, updateExpense } from '../groups/mutations';
import type { GroupSnapshot } from '../groups/store';
import { t } from '../i18n';
import { ReceiptError, processReceipt, receiptProblemMessage, type Processed } from '../receipts/process';
import { readReceiptFile } from '../receipts/ocrImage';
import { findDuplicateReceipt } from '../../../src/domain/receiptDuplicate';
import { findReceiptTotal } from '../../../src/domain/receiptTotal';
import { ReceiptTotalCheck } from './ReceiptTotalCheck';
import { holdForApproval, uploadReceipt } from '../receipts/upload';
import { forgetItems, recallItems, rememberItems } from '../../../src/features/expenses/itemMemory';
import { browserItemStore } from './itemStore';
import { ItemizeFields } from './ItemizeFields';
import { HelpLink } from '../components/HelpLink';
import { Icon } from '../components/Icon';
import { OfflineReason, offlineProps } from '../components/OfflineHint';
import { useOnline } from '../components/useOnline';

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
/** A request that got no answer at all (fetch failed or timed out), as opposed to an error the server sent. */
const noAnswer = (e: unknown) => e instanceof TypeError || (e instanceof DOMException && e.name === 'TimeoutError');
/**
 * What went wrong and what to do next, in the app's words (hi/te come from the shared table). A specific `reason` beats
 * the broad code. With no answer, a change may have landed before the connection dropped (being offline now does not
 * prove it was never sent), so a write always says to check first. Only a `read` (the call only loads) may say offline.
 */
export const serverMessage = (e: unknown, read = false) => {
  const err = e as ApiError | null;
  if (err?.reason) return t(reasonMessage(err.reason));
  if (noAnswer(e) && !read) return t(reasonMessage('NOT_CONFIRMED'));
  if (noAnswer(e) && typeof navigator !== 'undefined' && navigator.onLine === false) return t(cloudErrorMessage('OFFLINE'));
  return t(SERVER_MESSAGES[err?.code ?? ''] ?? 'Could not save. Check your connection and try again.');
};

type Conflict = { revision: number; doc: ExpenseDoc };
type FieldError = { field: EntryError['field']; message: string };
/** Which errors an edit to a form key clears: the field itself, plus whatever is computed from it. */
const TOUCHES: Record<string, EntryError['field'][]> = {
  amountText: ['amount', 'payer', 'split', 'rate'], paidCurrency: ['amount', 'rate', 'payer', 'split'], rateText: ['rate'], description: ['description'],
  payerId: ['payer'], payerTexts: ['payer'], expenseDate: ['date', 'payer', 'split'], splitIds: ['split'], shareMode: ['split'], shareTexts: ['split'], itemDraft: ['split', 'amount'], preJoinOk: ['split'],
};
const bytesText = (n: number) => n >= 1024 * 1024 ? t('{0} MB', [(n / 1024 / 1024).toFixed(1)]) : t('{0} KB', [Math.max(1, Math.round(n / 1024))]);

/** A form row: label (the control's accessible name), required marker, hint and inline error wired up with aria-*. */
function Field({ id, label, required = false, hint, error, className = '', children }: {
  id: string; label: string; required?: boolean; hint?: ReactNode; error?: string | null; className?: string;
  children: (p: { id: string; 'aria-invalid'?: true; 'aria-required'?: true; 'aria-describedby'?: string }) => ReactNode;
}) {
  const hintId = `${id}-hint`, errId = `${id}-err`;
  const describedby = [hint ? hintId : null, error ? errId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className={`field${error ? ' invalid' : ''} ${className}`.trim()}>
      <span className="field-head">
        <label htmlFor={id}>{label}</label>
        {required && <><span className="req" aria-hidden="true">*</span><span className="hint">{t('(required)')}</span></>}
      </span>
      {children({ id, ...(error && { 'aria-invalid': true as const }), ...(required && { 'aria-required': true as const }), 'aria-describedby': describedby })}
      {hint && <small id={hintId} className="hint">{hint}</small>}
      {error && <small id={errId} className="field-error"><Icon name="alert" size={16} />{' '}{error}</small>}
    </div>
  );
}

/** Add (expense === null) or edit. "Saved" is only claimed after the server acknowledges. */
export function ExpenseDialog({ groupId, snap, uid, expense, canDelete, startDelete = false, onDone, onCancel, onRepeat, initial, newExpenseId, title }: {
  groupId: string; snap: GroupSnapshot; uid: string; expense: ExpenseDoc | null; canDelete: boolean; startDelete?: boolean; onDone: (msg: string, requestId?: string) => void; onCancel: () => void;
  /** Set when recurring expenses are on: opens the recurring editor starting from this expense. */
  onRepeat?: (seed: RecurringSeed) => void;
  /** A recurring occurrence: the form starts from the template, saves under its deterministic id (two people adding it collide), and the heading says which. */
  initial?: EntryState; newExpenseId?: string; title?: string;
}) {
  const g = snap.group!;
  const online = useOnline();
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
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState(false);
  const [more, setMore] = useState(() => !!form.receiptId || !!form.chosenCategoryId);
  const [thumb, setThumb] = useState<string | null>(null);
  const summary = useRef<HTMLDivElement>(null);
  const uid0 = useId();
  const fid = (name: string) => `${uid0}-${name}`;
  const [itemsMismatch, setItemsMismatch] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(startDelete);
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
  // A picked photo (or a date problem) lives in the folded part, so keep that part open for it.
  const dateFailed = errors.some((x) => x.field === 'date');
  useEffect(() => { if (photo || dateFailed) setMore(true); }, [photo, dateFailed]);
  // Thumbnail of the processed photo; the object URL is revoked when the photo goes away.
  useEffect(() => {
    if (!photo || typeof URL.createObjectURL !== 'function') { setThumb(null); return; }
    const url = URL.createObjectURL(photo.processed.blob);
    setThumb(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  const confirmRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (startDelete) confirmRef.current?.scrollIntoView?.({ block: 'center' }); }, [startDelete]);
  const patch = (p: Partial<EntryState>) => {
    if (busyRef.current) return;
    op.current = null; setForm((f) => ({ ...f, ...p }));
    // An error goes away as soon as the field it names is edited; the amount also feeds the payer and split sums.
    const touched = new Set(Object.keys(p).flatMap((k) => TOUCHES[k] ?? []));
    if (touched.size) setErrors((e) => (e.some((x) => touched.has(x.field)) ? e.filter((x) => !touched.has(x.field)) : e));
  };

  const code = paidCurrencyOf(form, ctx);
  const preview = conversionPreview(form, ctx);
  const late = lateInSplit(form, ctx);
  const key = preJoinKey(form, ctx);
  const sharing = editorParticipants(snap.participants, form.expenseDate, g.accountingStartDate, expense);
  // Amounts, percentages and shares are behind advancedSplits; an expense already saved that way stays editable.
  useFeatures();
  const advanced = isEnabled('advancedSplits') || (!!expense && isShareMode(expense.splitMode));
  const choice = form.itemDraft ? 'ITEMS' : form.shareMode ?? (form.splitIds ? 'SOME' : 'EVERYONE');
  // "By item" makes an EXACT split from item rows (offered with advancedSplits + receiptItemization; item rows already open stay editable). "Everyone" on a row means people who had joined by the date.
  const everyone = sharing.filter((p) => automaticallyShares(p, form.expenseDate, g.accountingStartDate)).map((p) => p.participantId);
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
  // Same amount, nearly the same day and the same place as a live expense: a warning only.
  const possibleDup = findPossibleDuplicate({ amountMinor: amount.ok ? amount.value : 0, currencyCode: code, date: form.expenseDate, description: form.description }, snap.expenses as never, expense?.expenseId);
  const dupOf = (sha256: string) => findDuplicateReceipt(sha256, snap.receipts, snap.expenses, expense?.expenseId);

  async function pick(file: File | undefined) {
    if (!file || busyRef.current) return;
    busyRef.current = true; setBusy(true); setPicking(true);
    setPhotoError(null);
    try {
      const processed = await processReceipt(file);
      // A new photo is a new receipt id; the expense must name it before bytes can be sent.
      const receiptId = newId();
      setPhoto({ receiptId, processed, name: file.name }); op.current = null;
      billFor.current = receiptId;
      setBill({ receiptId, checking: true, lines: null, dismissed: false });
      // Read from the original file, not the compressed attachment: OCR keeps its own resolution (tall bills are tiled).
      void readReceiptFile(file).catch(() => null).then((lines) => {
        if (billFor.current !== receiptId) return; // replaced or removed meanwhile
        setBill({ receiptId, checking: false, lines, dismissed: false });
      });
    } catch (e) { setPhotoError(t(receiptProblemMessage[e instanceof ReceiptError ? e.problem : 'UNREADABLE'])); }
    finally { busyRef.current = false; setBusy(false); setPicking(false); }
  }

  async function run(fn: (operationId: string) => Promise<unknown>, done: string, after?: (by: AccountSnapshot) => void) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setSaving(true); setFailure(null);
    op.current ??= newId();
    // Everything after the save belongs to the account that made it; a sign-out or switch meanwhile voids it (review 11-07 #1).
    const by = accountSnapshot();
    try { await fn(op.current); op.current = null; if (!isCurrentAccount(by)) return; after?.(by); onDone(done); }
    catch (e) {
      const err = e as ApiError;
      if (err?.code === 'APPROVAL_REQUIRED' && err.requestId) {
        // The server already filed the request: it is not saved, and sending it again would only find the same one.
        op.current = null; onDone(awaitingMessage(receiverName), err.requestId); return;
      }
      if (err?.code === 'APPROVAL_REQUIRED' && expense) {
        // The group asks everyone affected first: send the same change as a request instead.
        try {
          if (!isCurrentAccount(by)) return;
          const sent = await (pendingChange.current ?? (() => Promise.reject(e)))() as { requestId?: string } | null;
          if (!isCurrentAccount(by)) return;
          // The expense does not name this receipt yet: keep the bytes until the approved request does.
          if (photo && sent?.requestId) holdForApproval({ groupId, expenseId: expense.expenseId, receiptId: photo.receiptId, requestId: sent.requestId, processed: photo.processed }, by.uid);
          op.current = null; onDone(isPayment ? awaitingMessage(receiverName) : t('Sent for approval. Everyone affected will be asked.'), sent?.requestId); }
        catch (e2) { setFailure(serverMessage(e2)); }
        finally { setBusy(false); setSaving(false); }
        return;
      }
      if (err?.code === 'CONFLICT' && err.server) { if (!expense) createLanded.current = true; setConflict(err.server as Conflict); op.current = null; }
      else setFailure(err?.code === 'PAYER_BEFORE_JOIN' && err.date ? t('The payer had not joined by {0}.', [err.date]) : serverMessage(e));
    } finally { busyRef.current = false; setBusy(false); setSaving(false); }
  }

  /** A failed submit lists everything wrong, opens the folded part if the problem is in it, and moves focus to that list. */
  function failSubmit(list: FieldError[]) {
    setErrors(list);
    if (list.some((x) => x.field === 'date')) setMore(true);
    setTimeout(() => summary.current?.focus(), 0);
  }

  function submit(ev: FormEvent, expectedRevision = revision) {
    ev.preventDefault();
    if (busyRef.current || !online) return;
    if (!op.current) submittedAt.current = Date.now();
    if (itemized && !itemized.ok) { failSubmit([{ field: 'split', message: itemizeErrorText(itemized, form.itemDraft!)! }]); return; }
    if (itemized?.ok && itemized.needsCheck) { failSubmit([{ field: 'split', message: t("Receipt totals don't match. Review the numbers before continuing.") }]); return; }
    const entry = itemized?.ok ?{ ...form, ...itemized.patch } : form;
    const r = validateEntry(photo ? { ...entry, receiptId: photo.receiptId } : entry, ctx, submittedAt.current);
    if (!r.ok) { failSubmit(r.errors.map((x) => ({ field: x.field, message: entryErrorMessage(x, ctx) }))); return; }
    setErrors([]);
    const expenseId = expense?.expenseId ?? newExpenseId ?? (createdExpenseId.current ??= newId());
    // The upload starts only after the server has the expense naming this receipt; a failed upload never undoes the save.
    const after = (by: AccountSnapshot) => {
      void rememberItems(browserItemStore, expenseId, form.itemDraft);
      if (photo) void uploadReceipt(groupId, expenseId, photo.receiptId, photo.processed, by.uid);
    };
    pendingChange.current = expense ? () => requestExpenseChange(groupId, 'update', expenseId, expectedRevision, fields({ ...r.expense, expenseId })) : null;
    void run((operationId) => expense || createLanded.current
      ? updateExpense(operationId, groupId, expectedRevision, { ...r.expense, expenseId } as never)
      : createExpense(operationId, groupId, { ...r.expense, expenseId } as never), t('Saved'), after);
  }

  const yours = (ev: FormEvent) => { if (conflict) { setRevision(conflict.revision); const c = conflict; setConflict(null); submit(ev, c.revision); } };

  const errOf = (f: EntryError['field']) => errors.find((x) => x.field === f)?.message ?? null;
  // Rate hint for a foreign currency: always "we do not look it up"; the latest rate used for it in this group when there is one.
  const lastRate = code === g.groupCurrencyCode ? null : snap.expenses
    .filter((e) => !e.deletedAt && e.originalCurrencyCode === code && e.rateSource === 'MANUAL' && e.expenseId !== expense?.expenseId)
    .sort((x, y) => (x.expenseDate < y.expenseDate ? 1 : x.expenseDate > y.expenseDate ? -1 : 0))[0]?.rateToGroupCurrency;
  const focusField = (f: EntryError['field']) => {
    if (f === 'date') setMore(true);
    const target = { amount: 'amount', description: 'description', payer: 'payer', date: 'date', rate: 'rate', split: 'split' }[f];
    setTimeout(() => document.getElementById(fid(target))?.focus(), 0);
  };
  const splitHint = form.itemDraft ? null
    : form.shareMode === 'EXACT' ? t('Type what each person owes. The amounts must add up to the total.')
    : form.shareMode === 'PERCENT' ? t("Type each person's percentage. They must add up to 100.")
    : form.shareMode === 'WEIGHTED' ? t('Shares: 2 shares costs twice as much as 1.')
    : form.splitIds ? t('Only the people you tick share this equally.')
    : t('Everyone who has joined by the date shares this equally.');
  const remaining = shares && shares.bad.length === 0 && !form.itemDraft && form.shareMode !== 'WEIGHTED' && shares.remaining !== null ? shares.remaining : null;
  const typedAmount = itemized?.ok ? itemized.patch.amountText : form.amountText;

  return (
    <section ref={box} className="card stack full expense-sheet" role="dialog" aria-modal="true" aria-labelledby="expense-title" aria-busy={busy}>
      <div className="sheet-head"><h2 id="expense-title" tabIndex={-1} ref={heading}>{title ?? (expense ? t('Edit expense') : t('Add expense'))}</h2><HelpLink to="add-expense" label={t('Help with {0}', [t('Add expense')])} newTab /></div>
      {conflict && (
        <div role="alertdialog" aria-labelledby="conflict-title" className="stack">
          <h3 id="conflict-title">{t('Someone else changed this expense')}</h3>
          <p>{t('Latest: {0}, {1}', [conflict.doc.description, formatMoney(conflict.doc.convertedGroupAmountMinor, g.groupCurrencyCode)])}</p>
          <button type="button" className="btn secondary" disabled={busy} onClick={() => onDone(t('Showing the latest version'))}>{t('Use the latest')}</button>
          <button type="button" className="btn" disabled={busy} onClick={yours}>{t('Keep mine')}</button>
        </div>
      )}
      {errors.length > 0 && (
        <div role="alert" className="notice bad" tabIndex={-1} ref={summary}>
          <p><strong><Icon name="alert" size={16} />{' '}{t('Please fix the following before saving:')}</strong></p>
          <ul className="err-list">{errors.map((x) => <li key={x.message}><button type="button" className="link" onClick={() => focusField(x.field)}>{x.message}</button></li>)}</ul>
        </div>
      )}
      {failure && <p role="alert" className="error">{failure}</p>}
      <form className="stack full" onSubmit={submit} noValidate>
        <fieldset className="stack full form-fields" disabled={busy}>
        <Field id={fid('description')} label={t('Description')} required error={errOf('description')}>
          {(a) => <input {...a} maxLength={100} value={form.description} onChange={(e) => patch({ description: e.target.value })} />}
        </Field>
        {possibleDup && <p role="status" className="notice warn"><span aria-hidden="true">! </span>{t('This looks like “{0}” on {1}, which is already in this group. Save only if it is a different purchase.', [possibleDup.description || t('another expense'), possibleDup.expenseDate])}</p>}
        <div className="amount-row">
          <Field id={fid('amount')} label={t('Amount')} required error={errOf('amount')} hint={form.itemDraft ? t('The amount is the total of the items.') : undefined}>
            {(a) => <input {...a} inputMode="decimal" value={typedAmount} readOnly={!!form.itemDraft} onChange={(e) => patch({ amountText: e.target.value })} />}
          </Field>
          <Field id={fid('currency')} label={t('Currency')}>
            {(a) => (
              <select {...a} value={code} onChange={(e) => patch({ paidCurrency: e.target.value === g.groupCurrencyCode ? null : e.target.value })}>
                {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            )}
          </Field>
        </div>
        {photo && bill && bill.receiptId === photo.receiptId && !bill.dismissed && (
          <ReceiptTotalCheck explain checking={bill.checking} billMinor={bill.lines ? findReceiptTotal(bill.lines, code)?.amountMinor ?? null : null} typedMinor={(() => { const shown = parseAmountToMinor(typedAmount, code); return shown.ok ? shown.value : null; })()} code={code} canUse={!form.itemDraft}
            onUse={(amountText) => { patch({ amountText }); setBill({ ...bill, dismissed: true }); }} onKeep={() => setBill({ ...bill, dismissed: true })} />
        )}
        {code !== g.groupCurrencyCode && (
          <Field id={fid('rate')} label={t('1 {0} equals how many {1}?', [code, g.groupCurrencyCode])} required error={errOf('rate')}
            hint={<>{t('Enter the rate you used. We do not look it up.')}{lastRate && ` ${t('Last rate used in this group: 1 {0} = {1} {2}.', [code, lastRate, g.groupCurrencyCode])}`}{preview && <><br />{preview}</>}</>}>
            {(a) => <input {...a} inputMode="decimal" value={form.rateText} onChange={(e) => patch({ rateText: e.target.value })} />}
          </Field>
        )}
        <Field id={fid('payer')} label={t('Paid by')} required error={errOf('payer')}>
          {(a) => (
            <select {...a} value={form.payerTexts ? 'SEVERAL' : form.payerId ?? ''} onChange={(e) => choosePayer(e.target.value)}>
              <option value="">{t('Choose…')}</option>
              {sharing.map((p) => <option key={p.participantId} value={p.participantId}>{p.displayName}</option>)}
              {severalPayers && <option value="SEVERAL">{t('Several people')}</option>}
            </select>
          )}
        </Field>
        {form.payerTexts && (
          <fieldset className="stack">
            <legend>{t('Type what each person paid, in {0}. Leave anyone out with 0.', [code])}</legend>
            {sharing.map((p) => (
              <label key={p.participantId} className="field">{t('{0} paid ({1})', [p.displayName, code])}
                <input inputMode="decimal" placeholder="0" value={form.payerTexts![p.participantId] ?? ''}
                  onChange={(e) => patch({ payerTexts: { ...form.payerTexts, [p.participantId]: e.target.value } })} />
              </label>
            ))}
            {payments && payments.bad.length === 0 && payments.remaining !== null && <p className={`chip ${payments.remaining === 0n ? 'good' : 'warn'}`} aria-live="polite"><Icon name={payments.remaining === 0n ? 'check' : 'alert'} size={16} /> {payerRemainderText(payments.remaining, code)}</p>}
            {payments && payments.bad.length > 0 && <p aria-live="polite">{t('Check the amount {0} paid.', [listNames(payments.bad.map((id) => sharing.find((p) => p.participantId === id)?.displayName ?? ''))])}</p>}
          </fieldset>
        )}
        <fieldset className={`stack split-fieldset${errOf('split') ? ' invalid' : ''}`} id={fid('split')} tabIndex={-1} aria-describedby={`${fid('split')}-hint${errOf('split') ? ` ${fid('split')}-err` : ''}`}>
          <legend>{t('Split between')}</legend>
          {advanced ? (
            <select aria-label={t('Split between')} value={choice} onChange={(e) => chooseSplit(e.target.value)} aria-invalid={errOf('split') ? true : undefined}>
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
          <small id={`${fid('split')}-hint`} className="hint">{splitHint}</small>
          {errOf('split') && <small id={`${fid('split')}-err`} className="field-error"><Icon name="alert" size={16} />{' '}{errOf('split')}</small>}
          {itemsMismatch && !form.itemDraft && <p role="status"><small>{t('The saved item details no longer match how this expense is split, so the saved split is shown.')}</small></p>}
          {form.itemDraft && itemized && <ItemizeFields draft={form.itemDraft} onChange={setItems} result={itemized} people={sharing} code={code} />}
          {form.shareMode && !form.itemDraft && sharing.map((p) => (
            <label key={p.participantId} className="field">{form.shareMode === 'PERCENT' ? t('{0} (%)', [p.displayName]) : form.shareMode === 'EXACT' ? `${p.displayName} (${code})` : p.displayName}
              <input inputMode={form.shareMode === 'WEIGHTED' ? 'numeric' : 'decimal'} placeholder="0" value={form.shareTexts[p.participantId] ?? ''}
                onChange={(e) => patch({ shareTexts: { ...form.shareTexts, [p.participantId]: e.target.value } })} />
            </label>
          ))}
          {shares && shares.bad.length > 0 && form.shareMode && !form.itemDraft && (
            <p className="notice warn" role="status">{entryErrorMessage({ field: 'split', code: 'BAD_SHARES', mode: form.shareMode, participantIds: shares.bad }, ctx)}</p>
          )}
          {remaining !== null && (
            <p className={`chip ${remaining === 0n ? 'good' : 'warn'}`} aria-live="polite"><Icon name={remaining === 0n ? 'check' : 'alert'} size={16} /> {shareRemainderText(form.shareMode as 'EXACT' | 'PERCENT', remaining, code)}</p>
          )}
          {!form.shareMode && form.splitIds && sharing.map((p) => (
            <label key={p.participantId}><input type="checkbox" checked={form.splitIds!.includes(p.participantId)}
              onChange={(e) => patch({ splitIds: e.target.checked ? [...form.splitIds!, p.participantId] : form.splitIds!.filter((i) => i !== p.participantId) })} /> {p.displayName}</label>
          ))}
          {late.length > 0 && key && (
            <label><input type="checkbox" checked={form.preJoinOk === key} onChange={(e) => patch({ preJoinOk: e.target.checked ? key : null })} /> {t('Include people who had not joined by this date anyway')}</label>
          )}
        </fieldset>
        <details className="more-options" open={more} onToggle={(e) => setMore(e.currentTarget.open)}>
          <summary>{t('More options')}</summary>
          <div className="stack full">
            <Field id={fid('date')} label={t('Date')} error={errOf('date')}>
              {(a) => <input {...a} type="date" value={form.expenseDate} onChange={(e) => patch({ expenseDate: e.target.value })} />}
            </Field>
            <Field id={fid('category')} label={t('Category')}>
              {(a) => (
                <select {...a} value={form.chosenCategoryId ?? ''} onChange={(e) => patch({ chosenCategoryId: e.target.value || null })}>
                  <option value="">{t('Automatic')}</option>
                  {categories.filter((c) => !c.archived).map((c) => <option key={c.categoryId} value={c.categoryId}>{c.label}</option>)}
                </select>
              )}
            </Field>
            <fieldset className="stack">
              <legend>{t('Receipt photo')}</legend>
              {photo && dupOf(photo.processed.sha256) && <p role="status" className="notice warn"><span aria-hidden="true">! </span>{t('This photo is already on “{0}”.', [dupOf(photo.processed.sha256)!.description])}</p>}
              <label className="file-drop">
                <input type="file" accept="image/*" capture="environment" aria-describedby={`${fid('photo')}-hint`} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
                <span className="file-drop-text">{t('Add or replace photo')}</span>
              </label>
              <small id={`${fid('photo')}-hint`} className="hint">{t('The photo uploads after you save.')}</small>
              {picking && <p className="chip" role="status">{t('Processing…')}</p>}
              {photo ? (
                <div className="photo-chosen">
                  {thumb && <img src={thumb} alt="" width={72} height={72} />}
                  <div className="photo-meta">
                    <span className="chip good"><Icon name="check" size={16} /> {t('Photo ready: {0}', [photo.name])}</span>
                    <small>{bytesText(photo.processed.byteSize)}</small>
                  </div>
                </div>
              ) : form.receiptId && <p className="chip">{t('This expense has a photo.')}</p>}
              {photoError && <p role="alert" className="notice bad"><Icon name="alert" size={16} />{' '}{photoError}</p>}
              {(photo || form.receiptId) && <button type="button" className="btn secondary" onClick={() => { billFor.current = null; setBill(null); setPhoto(null); patch({ receiptId: null }); }}>{t('Remove photo')}</button>}
            </fieldset>
          </div>
        </details>
        </fieldset>
        {expense && onRepeat && !confirmDelete && (() => {
          const seed = recurringSeedOf(expense);
          return seed ? <div className="danger-zone"><button className="btn secondary" type="button" disabled={busy} onClick={() => onRepeat(seed)}>{t('Repeat monthly')}</button></div> : null;
        })()}
        {expense && canDelete && (confirmDelete ? (
          <div className="stack danger-zone" ref={confirmRef}>
            <p>{t('Delete this expense? You can restore it afterwards.')}</p>
            <button className="btn danger" type="button" disabled={busy} onClick={() => { pendingChange.current = () => requestExpenseChange(groupId, 'delete', expense.expenseId, revision); void run((operationId) => deleteExpense(operationId, groupId, expense.expenseId, revision), t('Deleted'), () => { void forgetItems(browserItemStore, expense.expenseId); }); }}>{t('Delete')}</button>
            <button className="btn secondary" type="button" disabled={busy} onClick={() => setConfirmDelete(false)}>{t('Keep it')}</button>
          </div>
        ) : <div className="danger-zone"><button className="btn secondary danger" type="button" disabled={busy} onClick={() => setConfirmDelete(true)}>{t('Delete expense')}</button></div>)}
        <OfflineReason id="save-offline" />
        <div className="sticky-actions">
          <button className="btn" type="submit" disabled={busy || !!conflict} {...offlineProps(online, 'save-offline')} onClick={(e) => { if (!online) e.preventDefault(); }}>{saving ? t('Saving…') : t('Save')}</button>
          <button className="btn secondary" type="button" disabled={busy} onClick={onCancel}>{t('Cancel')}</button>
        </div>
      </form>
    </section>
  );
}
