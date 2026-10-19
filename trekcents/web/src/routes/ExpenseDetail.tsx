import { useEffect, useRef } from 'react';
import type { ExpenseDoc, ReceiptDoc } from '../../../src/domain/schema';
import { formatMoney } from '../../../src/domain/money';
import { useDialog } from '../components/useDialog';
import { ReceiptStatus } from '../receipts/ReceiptStatus';
import { t } from '../i18n';

/**
 * Read-only detail for one expense, from data already loaded. Writers also get Edit and Delete; viewers can still read everything.
 * Delete for an ordinary expense opens the edit sheet at its "Delete this expense?" step, so there is one delete flow.
 */
export function ExpenseDetail({ expense, title, category, payers, money, split, receipts, canWrite, editable, payment, addedOn, onClose, onEdit, onDelete, onViewPhoto }: {
  expense: ExpenseDoc; title: string; category: string; payers: string[]; money: (n: number) => string; split: { id: string; name: string; minor: number }[] | null;
  receipts: readonly ReceiptDoc[]; canWrite: boolean; editable: boolean; payment: boolean; addedOn?: string | null;
  onClose: () => void; onEdit: () => void; onDelete: () => void; onViewPhoto: (e: ExpenseDoc) => void;
}) {
  const box = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useDialog(box, onClose);
  useEffect(() => { heading.current?.focus(); }, []);
  const foreign = expense.originalCurrencyCode && money(0) !== formatMoney(0, expense.originalCurrencyCode);
  return (
    <section ref={box} className="card stack full" role="dialog" aria-modal="true" aria-labelledby="detail-title">
      <h3 id="detail-title" tabIndex={-1} ref={heading}>{title}</h3>
      <dl className="detail-list full">
        <div><dt>{t('Amount')}</dt><dd>{money(expense.convertedGroupAmountMinor)}{foreign && <small> ({t('Original: {0}', [formatMoney(expense.originalAmountMinor, expense.originalCurrencyCode)])})</small>}</dd></div>
        <div><dt>{t('Date')}</dt><dd>{expense.expenseDate}</dd></div>
        {addedOn && <div><dt>{t('Added on')}</dt><dd>{addedOn}</dd></div>}
        <div><dt>{t('Paid by')}</dt><dd>{payers.join(', ')}</dd></div>
        <div><dt>{t('Category')}</dt><dd>{category}</dd></div>
        {split && split.length > 0 && (
          <div><dt>{payment ? t('Paid to') : t('Split')}</dt>
            <dd><ul className="list detail-split">{split.map((x) => <li key={x.id}><span>{x.name}</span> <span>{money(x.minor)}</span></li>)}</ul></dd></div>
        )}
        <div><dt>{t('Receipt photo')}</dt>
          <dd>{expense.receiptId ? <ReceiptStatus expense={expense} receipts={receipts} canWrite={canWrite} onView={onViewPhoto} /> : t('No receipt photo')}</dd></div>
      </dl>
      <div className="account-actions">
        {canWrite && editable && !payment && <button type="button" className="btn" onClick={onEdit}>{t('Edit')}</button>}
        {canWrite && (editable || payment) && <button type="button" className="btn secondary danger" onClick={onDelete}>{payment ? t('Delete payment') : t('Delete expense')}</button>}
        <button type="button" className="btn secondary" onClick={onClose}>{t('Close')}</button>
      </div>
    </section>
  );
}
