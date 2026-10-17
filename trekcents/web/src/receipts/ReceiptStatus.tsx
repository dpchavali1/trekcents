import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ExpenseDoc, ReceiptDoc } from '../../../src/domain/schema';
import { useDialog } from '../components/useDialog';
import { t } from '../i18n';
import { ZoomableImage } from './ZoomableImage';
import { localReceipts, retryUpload, subscribeReceipts, viewReceipt } from './upload';

/**
 * Four honest states for a photo: uploading, failed (retry), unavailable, or ready to view.
 * No receiptId means no photo, which is also what a removed photo looks like.
 */
export function ReceiptStatus({ expense, receipts, canWrite, onView }: { expense: ExpenseDoc; receipts: readonly ReceiptDoc[]; canWrite: boolean; onView: (e: ExpenseDoc) => void }) {
  const local = useSyncExternalStore(subscribeReceipts, localReceipts).find((r) => r.receiptId === expense.receiptId);
  if (!expense.receiptId) return null;

  if (local?.state === 'UPLOADING') return <small className="receipt-status chip" role="status">{t('Saved. Photo uploading…')}</small>;
  if (local?.state === 'FAILED') {
    return (
      <small className="receipt-status" role="alert"><span>{t('Saved, but the photo did not upload.')}</span>
        {canWrite && <button type="button" className="btn secondary" onClick={() => void retryUpload(local.receiptId)}>{t('Try the photo again')}</button>}
      </small>
    );
  }
  const doc = receipts.find((r) => r.receiptId === expense.receiptId);
  if (doc?.status === 'FAILED') return <small className="receipt-status">{t('The photo could not be saved. Edit the expense to add it again.')}</small>;
  if (doc?.status !== 'READY') return <small className="receipt-status chip">{t('Photo unavailable')}</small>;

  return (
    <small className="receipt-status">
      <button type="button" className="btn secondary" aria-label={t('View photo for {0}', [expense.description])} onClick={() => onView(expense)}>{t('View photo')}</button>
    </small>
  );
}

/** Rendered outside the virtualized rows so it is never clipped. Loads on mount and revokes its object URL on close. */
export function PhotoViewer({ groupId, expense, onClose }: { groupId: string; expense: ExpenseDoc; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const box = useRef<HTMLElement>(null);
  useDialog(box, onClose);
  useEffect(() => {
    let live: string | null = null, gone = false;
    viewReceipt(groupId, expense.receiptId!).then((u) => { if (gone) URL.revokeObjectURL(u); else { live = u; setUrl(u); } }, () => { if (!gone) setError(true); });
    heading.current?.focus();
    return () => { gone = true; if (live) URL.revokeObjectURL(live); };
  }, [groupId, expense.receiptId]);
  return (
    <section ref={box} className="card stack full" role="dialog" aria-modal="true" aria-labelledby="photo-title">
      <h3 id="photo-title" tabIndex={-1} ref={heading}>{t('Receipt for {0}', [expense.description])}</h3>
      {!url && !error && <p role="status">{t('Loading…')}</p>}
      {error && <p role="alert" className="error">{t('This photo is unavailable right now.')}</p>}
      {url && <ZoomableImage src={url} alt={t('Receipt for {0}', [expense.description])} />}
      <button type="button" className="btn secondary" onClick={onClose}>{t('Close photo')}</button>
    </section>
  );
}
