import { useState } from 'react';
import { buildCsv, buildSummary, canExport, csvFileName, downloadCsv } from '../groups/exportFile';
import type { GroupSnapshot } from '../groups/store';
import { t } from '../i18n';

/** The panel under the toolbar; the toolbar's "Share and export" button opens it. */
export function ExportPanel({ id, open, groupId, snap, refresh }: { id: string; open: boolean; groupId: string; snap: GroupSnapshot; refresh: () => Promise<void> }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const ready = canExport(snap);
  const guard = async (fn: () => Promise<void> | void) => {
    setFailed(false); setMsg(null);
    try { await fn(); } catch { setFailed(true); }
  };
  const labels = () => ({ coverage: t('Complete'), asOf: t('As of'), period: t('Period'), total: t('Total'), paid: t('Paid'), share: t('Share'), balance: t('Balance'), transfers: t('Suggested transfers'), disclaimer: t('Suggested only; no payment has been made.') });
  const summary = () => buildSummary(groupId, snap, Date.now(), labels());
  return (
    <div id={id} className="tool-panel" hidden={!open}>
      <div className="stack">
        {!ready && <p role="status">{t('Export is available once every expense has loaded.')} <button type="button" className="btn secondary" onClick={() => void guard(refresh)}>{t('Refresh now')}</button></p>}
        <p>{t('Names and expenses are included. Receipts and invite links are not.')}</p>
        <button type="button" className="btn" disabled={!ready} onClick={() => void guard(() => { downloadCsv(buildCsv(groupId, snap, Date.now()), csvFileName(snap.group!.name, Date.now())); setMsg(t('CSV downloaded')); })}>{t('Download CSV')}</button>
        <button type="button" className="btn secondary" disabled={!ready} onClick={() => void guard(async () => { await navigator.clipboard.writeText(summary()); setMsg(t('Copied')); })}>{t('Copy summary')}</button>
        {typeof navigator !== 'undefined' && 'share' in navigator && (
          <button type="button" className="btn secondary" disabled={!ready} onClick={() => void guard(async () => { await navigator.share({ text: summary() }); })}>{t('Share summary')}</button>
        )}
        {msg && <p role="status">{msg}</p>}
        {failed && <p role="alert" className="error">{t('Could not share. Your data is unchanged. Try again.')}</p>}
      </div>
    </div>
  );
}
