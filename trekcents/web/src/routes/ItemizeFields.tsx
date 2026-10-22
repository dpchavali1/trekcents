// "By item" in the web ExpenseDialog (roadmap F4): the phone's item rows as plain form fields, typed by hand (no OCR on
// the web). Same pure itemizeForm.ts as the phone; item names stay in the form and only each person's amount is saved.
import type { ParticipantDoc } from '../../../src/domain/schema';
import { formatMoney } from '../../../src/domain/money';
import { EXTRA_KINDS, EXTRA_LABEL, itemizeErrorText, newItemRow, type DraftResult, type ItemDraft, type ItemRow } from '../../../src/features/expenses/itemizeForm';
import { t } from '../i18n';
import { Icon } from '../components/Icon';

export function ItemizeFields({ draft, onChange, result, people, code }: {
  draft: ItemDraft; onChange: (d: ItemDraft) => void; result: DraftResult; people: readonly ParticipantDoc[]; code: string;
}) {
  const setRow = (key: string, p: Partial<ItemRow>) => onChange({ ...draft, items: draft.items.map((r) => (r.key === key ? { ...r, ...p } : r)) });
  const toggle = (row: ItemRow, id: string, on: boolean) => {
    const cur = row.ids ?? [];
    setRow(row.key, { ids: on ? [...cur, id] : cur.filter((x) => x !== id) });
  };
  const fieldError = (row: ItemRow) => !result.ok && result.rowKey === row.key && result.error === 'BAD_AMOUNT' ? itemizeErrorText(result, draft) : null;

  return (
    <div className="stack">
      <p>{t('Add each item and pick who had it. Tax, service and tip follow what each person had.')}</p>
      {draft.items.map((row) => (
        <fieldset key={row.key} className="stack">
          <legend>{row.name.trim() || t('Item')}</legend>
          <label className="field">{t('Item')}
            <input maxLength={100} placeholder={t('e.g. Pizza')} value={row.name} onChange={(e) => setRow(row.key, { name: e.target.value })} />
          </label>
          <label className="field">{t('Price')} ({code})
            <input inputMode="decimal" placeholder="0" value={row.amountText} aria-invalid={!!fieldError(row)} aria-describedby={fieldError(row) ? `${row.key}-err` : undefined} onChange={(e) => setRow(row.key, { amountText: e.target.value })} />
          </label>
          {fieldError(row) && <small id={`${row.key}-err`} className="field-error"><Icon name="alert" size={16} />{' '}{fieldError(row)}</small>}
          <label><input type="checkbox" checked={row.ids === null} onChange={(e) => setRow(row.key, { ids: e.target.checked ? null : [] })} /> {t('Everyone')}</label>
          {row.ids !== null && people.map((p) => (
            <label key={p.participantId}><input type="checkbox" checked={row.ids!.includes(p.participantId)} onChange={(e) => toggle(row, p.participantId, e.target.checked)} /> {p.displayName}</label>
          ))}
          <button type="button" className="btn secondary" onClick={() => onChange({ ...draft, items: draft.items.filter((r) => r.key !== row.key) })}>{t('Remove item')}</button>
        </fieldset>
      ))}
      <button type="button" className="btn secondary" onClick={() => onChange({ ...draft, items: [...draft.items, newItemRow()] })}>{t('Add item')}</button>
      {EXTRA_KINDS.map((kind) => {
        const x = draft.extras[kind];
        const set = (p: Partial<typeof x>) => onChange({ ...draft, extras: { ...draft.extras, [kind]: { ...x, ...p } } });
        const err = !result.ok && result.extra === kind ? itemizeErrorText(result, draft) : null;
        return (
          <div key={kind} className="stack">
            <label className="field">{EXTRA_LABEL[kind]()} ({code})
              <input inputMode="decimal" placeholder="0" value={x.amountText} aria-invalid={!!err} aria-describedby={err ? `extra-${kind}-err` : undefined} onChange={(e) => set({ amountText: e.target.value })} />
            </label>
            {err && <small id={`extra-${kind}-err`} className="field-error"><Icon name="alert" size={16} />{' '}{err}</small>}
            {/[1-9]/.test(x.amountText) && (
              <select aria-label={t('How to share {0}', [EXTRA_LABEL[kind]()])} value={x.custom ? 'CUSTOM' : x.equal ? 'EQUAL' : 'PROP'} onChange={(e) => set({ equal: e.target.value === 'EQUAL', custom: e.target.value === 'CUSTOM' })}>
                <option value="PROP">{t('By what each had')}</option>
                <option value="EQUAL">{t('Equally')}</option>
                {kind === 'TIP' && <option value="CUSTOM">{t('Custom')}</option>}
              </select>
            )}
            {kind === 'TIP' && x.custom && /[1-9]/.test(x.amountText) && people.map((p) => (
              <label key={p.participantId} className="field">{t('Tip for {0}', [p.displayName])} ({code})
                <input inputMode="decimal" placeholder="0" value={x.customTexts?.[p.participantId] ?? ''} onChange={(e) => set({ customTexts: { ...x.customTexts, [p.participantId]: e.target.value } })} />
              </label>
            ))}
          </div>
        );
      })}
      <p aria-live="polite">{result.ok ? t('Total {0}', [formatMoney(result.totalMinor, code)]) : result.error === 'BAD_AMOUNT' ? null : itemizeErrorText(result, draft)}</p>
      {result.ok && result.subtotalMismatchMinor !== 0 && draft.printedSubtotalMinor != null && (
        <p role="alert">{t("The items don't add up to the receipt's subtotal. An item may be missing or misread.")}{' '}
          {t('The receipt says {0}; the items add up to {1}.', [formatMoney(draft.printedSubtotalMinor, code), formatMoney(draft.printedSubtotalMinor - result.subtotalMismatchMinor, code)])}</p>
      )}
      {result.ok && result.mismatchMinor !== 0 && draft.printedTotalMinor != null && (
        <p role="alert">{t("Receipt totals don't match. Review the numbers before continuing.")}{' '}
          {t('The receipt says {0}; the items and charges add up to {1}.', [formatMoney(draft.printedTotalMinor, code), formatMoney(result.totalMinor, code)])}</p>
      )}
      {result.ok && result.needsCheck && (
        <button type="button" className="btn secondary" onClick={() => onChange({ ...draft, acceptedMismatch: result.mismatchKey })}>{t('Continue anyway')}</button>
      )}
      <p><small>{t('Item names are not saved. Only what each person owes is saved.')}</small></p>
    </div>
  );
}
