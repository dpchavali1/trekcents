// Recurring expenses on the web (behind recurringExpenses), mirroring the phone's RecurringSheet and TemplateSheet:
// templates with the dates waiting to be added; Add opens the normal add-expense form for that date (the amount can be
// changed there: this is "Edit this occurrence"), Skip / Stop / Remove are template changes, and New / Edit make the
// template. Nothing is added to the group without the person pressing Save in the add-expense form (spec 8.3).
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { BUILT_IN_CATEGORIES } from '../../../src/domain/categories';
import { isLocalDate, todayIn, type LocalDate } from '../../../src/domain/dates';
import { parseAmountToMinor, formatMoney, minorToDecimalString } from '../../../src/domain/money';
import type { RecurringSeed } from '../../../src/domain/recurringSeed';
import { FREQUENCIES, MAX_INTERVALS, dueOccurrences, isRule, monthEndOf, occurrenceExpenseId, type Frequency } from '../../../src/domain/recurrence';
import { MAX_RECURRING, type RecurringFields } from '../../../src/domain/recurringCommands';
import type { RecurringDoc } from '../../../src/domain/schema';
import { canStop, fieldsOf, scheduleLabel, skipThrough, stopAfter, templateSummary } from '../../../src/features/recurring/recurringModel';
import { newId } from '../groups/api';
import { createRecurring, updateRecurring } from '../groups/mutations';
import type { GroupSnapshot } from '../groups/store';
import { t } from '../i18n';
import { serverMessage } from './ExpenseDialog';

const frequencyLabel = (f: Frequency) => ({
  DAILY: t('Daily'), WEEKLY: t('Weekly'), MONTHLY: t('Monthly'), MONTHLY_LAST_DAY: t('Last day of month'), YEARLY: t('Yearly'),
})[f];

type Confirm = { kind: 'stop' | 'remove'; doc: RecurringDoc };

export function RecurringPanel({ groupId, snap, canWrite, seed, onSeedDone, onAdd, onNotice }: {
  groupId: string; snap: GroupSnapshot; canWrite: boolean;
  /** A new recurring expense starting from an existing expense ("Repeat monthly"); cleared through onSeedDone. */
  seed?: RecurringSeed | null; onSeedDone?: () => void;
  onAdd: (doc: RecurringDoc, date: LocalDate) => void;
  onNotice: (message: string) => void;
}) {
  const g = snap.group!;
  const today = todayIn(g.accountingTimeZone);
  const [editing, setEditing] = useState<RecurringDoc | 'new' | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const present = useMemo(() => new Set(snap.expenses.map((e) => e.expenseId)), [snap.expenses]); // deleted ones too
  const live = snap.recurring.filter((d) => d.archivedAt == null);
  const views = useMemo(() => live.map((doc) => ({
    doc,
    // A rule this build does not understand offers nothing (fail closed).
    due: isRule(doc) ? dueOccurrences(doc, doc.doneThrough, today, (d) => present.has(occurrenceExpenseId(doc.recurringId, d))) : [],
  })), [live, today, present]);
  const dueCount = views.reduce((n, v) => n + v.due.length, 0);

  async function change(doc: RecurringDoc, body: { recurring: RecurringFields } | { archive: true }, done: string) {
    if (busy) return;
    setBusy(true); setProblem(null);
    try {
      await updateRecurring(newId(), groupId, doc.recurringId, doc.revision, body);
      setConfirm(null);
      onNotice(done);
    } catch (e) { setProblem(serverMessage(e)); }
    finally { setBusy(false); }
  }

  return (
    <section className="card stack full" aria-label={t('Recurring expenses')}>
      <div className="section-heading full">
        <div><span className="eyebrow">{t('Recurring expenses')}</span><h2>{t('Recurring expenses')}</h2></div>
      </div>
      {!views.length && <p>{t("Rent, subscriptions, bills: set them up once and add each one with a tap when it's due.")}</p>}
      {dueCount > 0 && <p role="status">{dueCount === 1 ? t('1 recurring expense due') : t('{0} recurring expenses due', [dueCount])}</p>}
      {problem && !editing && <p role="alert" className="error">{problem}</p>}
      {views.map(({ doc, due }) => (
        <div key={doc.recurringId} className="stack" data-testid={`recurring-${doc.recurringId}`}>
          <strong>{doc.description} · {formatMoney(doc.originalAmountMinor, doc.originalCurrencyCode)}</strong>
          <small>{templateSummary(doc, today)}</small>
          {due.map((date) => (
            <div key={date} className="row">
              <span>{t('Due {0}', [date])}</span>
              {canWrite && <>
                <button type="button" className="btn" disabled={busy} onClick={() => onAdd(doc, date)} aria-label={t('Add {0} for {1}', [doc.description, date])}>{t('Add')}</button>
                <button type="button" className="btn secondary" disabled={busy} onClick={() => void change(doc, { recurring: skipThrough(fieldsOf(doc), date) }, t('Skipped “{0}” for {1}.', [doc.description, date]))} aria-label={t('Skip {0} for {1}', [doc.description, date])}>{t('Skip')}</button>
              </>}
            </div>
          ))}
          {canWrite && (
            <div className="row">
              <button type="button" className="btn secondary" disabled={busy} onClick={() => { setProblem(null); setEditing(doc); }} aria-label={t('Edit {0}', [doc.description])}>{t('Edit')}</button>
              {canStop(doc, today) && <button type="button" className="btn secondary" disabled={busy} onClick={() => setConfirm({ kind: 'stop', doc })} aria-label={t('Stop {0}', [doc.description])}>{t('Stop')}</button>}
              <button type="button" className="btn secondary" disabled={busy} onClick={() => setConfirm({ kind: 'remove', doc })} aria-label={t('Remove {0}', [doc.description])}>{t('Remove')}</button>
            </div>
          )}
        </div>
      ))}
      {confirm && (
        <div role="alertdialog" aria-label={confirm.kind === 'stop' ? t('Stop “{0}”?', [confirm.doc.description]) : t('Remove “{0}”?', [confirm.doc.description])} className="stack">
          <h3>{confirm.kind === 'stop' ? t('Stop “{0}”?', [confirm.doc.description]) : t('Remove “{0}”?', [confirm.doc.description])}</h3>
          <p>{confirm.kind === 'stop'
            ? t('No dates after today are offered. Dates already due stay until you add or skip them. Saved expenses stay as they are.')
            : t('It stops repeating and disappears for everyone. Saved expenses stay as they are.')}</p>
          <div className="row">
            <button type="button" className="btn secondary" disabled={busy} onClick={() => { setConfirm(null); setProblem(null); }}>{t('Cancel')}</button>
            <button type="button" className="btn" disabled={busy}
              onClick={() => void change(confirm.doc, confirm.kind === 'stop' ? { recurring: stopAfter(fieldsOf(confirm.doc), today) } : { archive: true },
                confirm.kind === 'stop' ? t('Stopped “{0}”.', [confirm.doc.description]) : t('Removed “{0}”.', [confirm.doc.description]))}>
              {confirm.kind === 'stop' ? t('Stop repeating') : t('Remove')}
            </button>
          </div>
        </div>
      )}
      {canWrite && editing === null && !seed && (
        <button type="button" className="btn secondary" disabled={live.length >= MAX_RECURRING} onClick={() => { setProblem(null); setEditing('new'); }}>{t('New recurring expense')}</button>
      )}
      {(editing !== null || (canWrite && seed)) && (
        // Keyed by what the form edits, so switching from Edit A to Edit B remounts it: its fields, recurringId and
        // operation id must never carry over to another template.
        <TemplateForm key={editing === 'new' ? 'new' : editing ? `edit-${editing.recurringId}` : seed ? `seed-${seed.startDate}-${seed.description}` : 'form'} groupId={groupId} snap={snap} template={editing === 'new' || editing === null ? null : editing} seed={editing === null ? seed : null} today={today}
          onCancel={() => { setEditing(null); onSeedDone?.(); }} onSaved={(m) => { setEditing(null); onSeedDone?.(); onNotice(m); }} />
      )}
    </section>
  );
}


// Whether the server's template holds exactly these fields: then the send that put them there was this form's.
function sameFields(f: RecurringFields, doc: unknown): boolean {
  if (!doc || typeof doc !== 'object') return false;
  const d = doc as Record<string, unknown>;
  const keys = new Set([...Object.keys(f), 'explicitParticipantIds']);
  return [...keys].every((k) => JSON.stringify((f as unknown as Record<string, unknown>)[k] ?? null) === JSON.stringify(d[k] ?? null));
}
function TemplateForm({ groupId, snap, template, seed, today, onCancel, onSaved }: {
  groupId: string; snap: GroupSnapshot; template: RecurringDoc | null; seed?: RecurringSeed | null; today: LocalDate; onCancel: () => void; onSaved: (message: string) => void;
}) {
  const g = snap.group!;
  const base = template ?? seed ?? null; // what the fields start from: the template being edited, or the expense being repeated
  const code = base?.originalCurrencyCode ?? g.groupCurrencyCode;
  const people = snap.participants.filter((p) => p.isActive && !p.leftDate);
  const categories = [
    ...BUILT_IN_CATEGORIES.map((c) => ({ id: c.id, label: c.label })),
    ...snap.categories.filter((c) => !c.isBuiltIn && !c.archivedAt).map((c) => ({ id: c.categoryId, label: c.label })),
  ];
  const [description, setDescription] = useState(base?.description ?? '');
  const [amount, setAmount] = useState(base ? minorToDecimalString(base.originalAmountMinor, code) : '');
  const [payer, setPayer] = useState(base?.payerParticipantId ?? people[0]?.participantId ?? '');
  const [category, setCategory] = useState(base?.categoryId ?? categories.find((c) => c.id === 'other')?.id ?? categories[0]?.id ?? '');
  const [some, setSome] = useState<string[] | null>(base?.splitMode === 'EXPLICIT_EQUAL' ? [...(base.explicitParticipantIds ?? [])] : null);
  const [frequency, setFrequency] = useState<Frequency>(template && FREQUENCIES.includes(template.frequency) ? template.frequency : 'MONTHLY');
  const [interval, setInterval] = useState(String(template?.interval ?? 1));
  const [start, setStart] = useState<string>(base?.startDate ?? today);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [recurringId] = useState(() => template?.recurringId ?? newId());
  // One operationId per distinct submission: a retry of the same content reuses it (the server replays a send whose
  // answer was lost); changed content gets a new one, which the server would otherwise refuse as OPERATION_REUSED.
  const attempt = useRef<{ key: string; opId: string } | null>(null);
  // A create answering CONFLICT for this form's own recurringId means an earlier, unacknowledged attempt landed:
  // later saves update that template at the revision the server reported instead of creating it again.
  // An edit answering CONFLICT with exactly what an unacknowledged earlier attempt sent landed the same way.
  const landed = useRef<number | null>(null);
  const sent = useRef<RecurringFields[]>([]);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (busy) return;
    const errs: string[] = [];
    const amt = parseAmountToMinor(amount, code);
    if (!description.trim()) errs.push(t('Add a description.'));
    if (!amt.ok || amt.value <= 0) errs.push(t('Check the amount.'));
    if (!payer) errs.push(t('Choose who paid.'));
    if (some !== null && some.length === 0) errs.push(t('Pick at least one person.'));
    if (!isLocalDate(start)) errs.push(t('Check the date.'));
    const n = Number(interval);
    if (!Number.isInteger(n) || n < 1 || n > MAX_INTERVALS[frequency]) errs.push(t('Check how often it repeats.'));
    if (errs.length || !amt.ok) { setErrors(errs); return; }
    setErrors([]);
    const startDate = frequency === 'MONTHLY_LAST_DAY' ? monthEndOf(start) : start;
    const fields: RecurringFields = {
      recurringId, description: description.trim(), originalAmountMinor: amt.value, originalCurrencyCode: code, payerParticipantId: payer,
      splitMode: some === null ? 'AUTO_ELIGIBLE' : 'EXPLICIT_EQUAL', ...(some !== null && { explicitParticipantIds: [...some].sort() }),
      categoryId: category, frequency, interval: n, startDate,
      endDate: template?.endDate && template.endDate >= startDate ? template.endDate : null,
      doneThrough: template?.doneThrough ?? null,
    };
    const revision = landed.current ?? template?.revision ?? null;
    const key = JSON.stringify([revision, fields]);
    if (attempt.current?.key !== key) attempt.current = { key, opId: newId() };
    const { opId } = attempt.current;
    sent.current.push(fields);
    setBusy(true);
    try {
      if (revision !== null) await updateRecurring(opId, groupId, recurringId, revision, { recurring: fields });
      else await createRecurring(opId, groupId, fields);
      attempt.current = null;
      sent.current = [];
      onSaved(t('Saved “{0}”: {1}.', [fields.description, scheduleLabel({ frequency, interval: n })]));
    } catch (e) {
      const err = e as { code?: string; server?: { revision?: number; doc?: { recurringId?: string } } };
      const doc = err?.server?.doc;
      const ours = !template || sent.current.slice(0, -1).some((f) => sameFields(f, doc));
      if (err?.code === 'CONFLICT' && doc?.recurringId === recurringId && typeof err.server?.revision === 'number' && ours) {
        landed.current = err.server.revision;
        setErrors([serverMessage({ code: 'OPERATION_REUSED' })]); // "Something changed while sending. Press Save again."
      } else setErrors([serverMessage(e)]);
    }
    finally { setBusy(false); }
  }

  return (
    <form className="stack full" onSubmit={(e) => void submit(e)} noValidate aria-label={template ? t('Edit recurring expense') : t('New recurring expense')}>
      <h3>{template ? t('Edit recurring expense') : t('New recurring expense')}</h3>
      <p>{t('When a date comes round, the group screen offers to add it. The amount can be changed each time.')}</p>
      {errors.length > 0 && <div role="alert" className="error"><ul className="list">{errors.map((m) => <li key={m}>{m}</li>)}</ul></div>}
      <fieldset className="stack full form-fields" disabled={busy}>
        <label className="field">{t('Description')}<input maxLength={100} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        <label className="field">{t('Amount')} ({code})<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label className="field">{t('Paid by')}
          <select value={payer} onChange={(e) => setPayer(e.target.value)}>{people.map((p) => <option key={p.participantId} value={p.participantId}>{p.displayName}</option>)}</select>
        </label>
        <label className="field">{t('Category')}
          <select value={category} onChange={(e) => setCategory(e.target.value)}>{categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
        </label>
        <label><input type="checkbox" checked={some === null} onChange={(e) => setSome(e.target.checked ? null : people.map((p) => p.participantId))} /> {t('Everyone sharing on this date')}</label>
        {some !== null && people.map((p) => (
          <label key={p.participantId}><input type="checkbox" checked={some.includes(p.participantId)}
            onChange={(e) => setSome(e.target.checked ? [...some, p.participantId] : some.filter((x) => x !== p.participantId))} /> {p.displayName}</label>
        ))}
        <label className="field">{t('Repeats')}
          <select value={frequency} onChange={(e) => { const f = e.target.value as Frequency; setFrequency(f); setInterval(String(Math.min(Number(interval) || 1, MAX_INTERVALS[f]))); }}>
            {FREQUENCIES.map((f) => <option key={f} value={f}>{frequencyLabel(f)}</option>)}
          </select>
        </label>
        <label className="field">{t('Every')}
          <input type="number" min={1} max={MAX_INTERVALS[frequency]} value={interval} onChange={(e) => setInterval(e.target.value)} />
          <small>{isRule({ frequency, interval: Number(interval), startDate: frequency === 'MONTHLY_LAST_DAY' && isLocalDate(start) ? monthEndOf(start) : start }) ? scheduleLabel({ frequency, interval: Number(interval) }) : ''}</small>
        </label>
        <label className="field">{t('First date')}<input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></label>
      </fieldset>
      <div className="row">
        <button type="submit" className="btn" disabled={busy}>{template ? t('Save recurring expense') : t('Create recurring expense')}</button>
        <button type="button" className="btn secondary" disabled={busy} onClick={onCancel}>{t('Cancel')}</button>
      </div>
    </form>
  );
}
