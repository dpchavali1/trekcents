// "Upload receipt" / "Paste transaction" inside a group. Everything is deliberate: a chosen or dropped file, and
// a clipboard read only when the Paste button is tapped (never on load, focus or in the background). The result
// only prefills the normal expense form; nothing is saved here, and nothing leaves the browser.
import { useEffect, useId, useRef, useState } from 'react';
import { PINNED_CURRENCIES, allCurrencyCodes } from '../../../src/domain/currencies';
import type { EntryState } from '../../../src/features/expenses/entryForm';
import { MAX_SHARED_TEXT, type SharedExpenseCandidate } from '../../../src/share/parser';
import { useDialog } from '../components/useDialog';
import type { GroupSnapshot } from '../groups/store';
import { t } from '../i18n';
import { readReceiptFile } from '../receipts/ocrImage';
import { ReceiptError, receiptProblemMessage } from '../receipts/process';
import { candidateFromText, duplicateOf, prefillFromCandidate, rejectionMessage, type Prefill } from './candidate';

export type CaptureMode = 'upload' | 'paste';
type Result = { kind: 'rejected'; reason: NonNullable<SharedExpenseCandidate['rejectedReason']> } | { kind: 'nothing' } | { kind: 'review'; candidate: SharedExpenseCandidate };

export function CapturePanel({ mode, snap, base, onOpen, onClose }: { mode: CaptureMode; snap: GroupSnapshot; base: EntryState; onOpen: (entry: EntryState) => void; onClose: () => void }) {
  const box = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const fid = useId();
  const groupCurrency = snap.group!.groupCurrencyCode;
  const [text, setText] = useState('');
  const [note, setNote] = useState<string | null>(null); // a problem with the input, shown beside it; typed text is kept
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [currency, setCurrency] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const run = useRef(0); // a result that arrives after the panel was closed or restarted is dropped
  useDialog(box, onClose);
  useEffect(() => { heading.current?.focus(); return () => { run.current++; }; }, []);

  const show = (candidate: SharedExpenseCandidate) => {
    setConfirmed(false); setCurrency(candidate.currencyCode ?? groupCurrency);
    setResult(candidate.rejectedReason ? { kind: 'rejected', reason: candidate.rejectedReason } : candidate.amountText || candidate.merchant ? { kind: 'review', candidate } : { kind: 'nothing' });
  };

  async function readClipboard() {
    setNote(null);
    if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) return setNote(t('This browser does not allow reading the clipboard. Paste into the box with Ctrl+V or Cmd+V.'));
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) return setNote(t('The clipboard is empty. Copy the transaction text first, or type it in the box.'));
      setText(clip.slice(0, MAX_SHARED_TEXT));
      if (clip.length > MAX_SHARED_TEXT) setNote(t('The text was long, so only the first {0} characters are used.', [MAX_SHARED_TEXT]));
    } catch { setNote(t('The browser did not allow reading the clipboard. Paste into the box with Ctrl+V or Cmd+V.')); }
  }

  function readText() {
    if (!text.trim()) return setNote(t('Paste or type the transaction text first.'));
    setNote(null); show(candidateFromText(text, 'TEXT'));
  }

  async function readFile(file: File | undefined) {
    if (!file || busy) return;
    const mine = ++run.current;
    setBusy(true); setNote(null); setResult(null);
    try {
      const lines = await readReceiptFile(file);
      if (run.current !== mine) return;
      if (!lines?.length) setResult({ kind: 'nothing' });
      else show(candidateFromText(lines.join('\n'), 'IMAGE'));
    } catch (e) { if (run.current === mine) setNote(t(receiptProblemMessage[e instanceof ReceiptError ? e.problem : 'UNREADABLE'])); }
    finally { if (run.current === mine) setBusy(false); }
  }

  const prefill: Prefill | null = result?.kind === 'review' ? prefillFromCandidate(result.candidate, base, groupCurrency, currency) : null;
  const dup = prefill ? duplicateOf(prefill, groupCurrency, snap.expenses as never) : null;
  const mustConfirm = !!prefill?.needsCurrencyConfirm && !confirmed;
  const codes = [...PINNED_CURRENCIES as readonly string[], ...allCurrencyCodes().filter((c) => !(PINNED_CURRENCIES as readonly string[]).includes(c))];
  const title = mode === 'upload' ? t('Upload receipt') : t('Paste transaction');

  return (
    <section ref={box} className="card stack full" role="dialog" aria-modal="true" aria-labelledby={`${fid}-title`} aria-busy={busy}>
      <h2 id={`${fid}-title`} ref={heading} tabIndex={-1}>{title}</h2>
      {!result && mode === 'upload' && (
        <>
          <label className={`file-drop${over ? ' over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); void readFile(e.dataTransfer.files[0]); }}>
            <input type="file" accept="image/*" disabled={busy} aria-describedby={`${fid}-hint`} onChange={(e) => { void readFile(e.target.files?.[0]); e.target.value = ''; }} />
            <span className="file-drop-text">{t('Drop a receipt image here, or choose a file')}</span>
          </label>
          <small id={`${fid}-hint`} className="hint">{t('The photo is read on this device. It is not uploaded or kept.')}</small>
          {busy && <p className="chip" role="status">{t('Reading the receipt…')}</p>}
        </>
      )}
      {!result && mode === 'paste' && (
        <>
          <label htmlFor={`${fid}-text`}>{t('Transaction text')}</label>
          <textarea id={`${fid}-text`} rows={6} maxLength={MAX_SHARED_TEXT} value={text} aria-describedby={`${fid}-hint`} onChange={(e) => setText(e.target.value)} />
          <small id={`${fid}-hint`} className="hint">{t('Paste a bank message or receipt text. It is read on this device only. The clipboard is read only when you tap Paste from clipboard.')}</small>
          <div className="actions-row">
            <button type="button" className="btn secondary" onClick={() => void readClipboard()}>{t('Paste from clipboard')}</button>
            <button type="button" className="btn" onClick={readText}>{t('Read text')}</button>
          </div>
        </>
      )}
      {note && <p role="alert" className="notice warn">{note}</p>}
      {result?.kind === 'rejected' && <p role="status" className="notice warn">{rejectionMessage(result.reason)}</p>}
      {result?.kind === 'nothing' && <p role="status" className="notice warn">{t('Could not find an amount or a place. You can still add the expense yourself.')}</p>}
      {prefill && (
        <div className="stack" role="group" aria-label={t('What was found')}>
          <p role="status">{t('Check these before adding. Nothing is saved until you tap Save.')}</p>
          <dl>
            <dt>{t('Amount')}</dt><dd>{prefill.entry.amountText || t('Not found')}</dd>
            <dt>{t('Description')}</dt><dd>{prefill.entry.description || t('Not found')}</dd>
            <dt>{t('Date')}</dt><dd>{prefill.found.date ? prefill.entry.expenseDate : t('Not found')}</dd>
          </dl>
          {prefill.entry.amountText && (
            <>
              {prefill.needsCurrencyConfirm && <p role="alert" className="notice warn"><span aria-hidden="true">! </span>{prefill.currencyCode ? t('A bare “$” was read as {0}. Confirm the currency before continuing.', [prefill.currencyCode]) : t('No currency was found. Choose the currency before continuing.')}</p>}
              <label htmlFor={`${fid}-cur`}>{t('Currency')}</label>
              <select id={`${fid}-cur`} value={currency} onChange={(e) => { setCurrency(e.target.value); setConfirmed(false); }}>
                {codes.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              {prefill.needsCurrencyConfirm && <label><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> {t('The currency is correct')}</label>}
            </>
          )}
          {dup && <p role="status" className="notice warn"><span aria-hidden="true">! </span>{t('This looks like “{0}” on {1}, which is already in this group.', [dup.description ?? '', dup.expenseDate])}</p>}
        </div>
      )}
      <div className="actions-row">
        {prefill && <button type="button" className="btn" disabled={mustConfirm} onClick={() => onOpen(prefill.entry)}>{t('Continue to expense')}</button>}
        {result && result.kind !== 'review' && <button type="button" className="btn" onClick={() => onOpen(base)}>{t('Add expense yourself')}</button>}
        {result && <button type="button" className="btn secondary" onClick={() => { setResult(null); setNote(null); }}>{t('Back')}</button>}
        <button type="button" className="btn secondary" onClick={onClose}>{t('Cancel')}</button>
      </div>
    </section>
  );
}
