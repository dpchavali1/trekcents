import { useState } from 'react';
import { call } from '../auth/api';
import { buildCsv, buildSettlementText, buildSummary, canExport, csvFileName, downloadCsv } from '../groups/exportFile';
import type { GroupSnapshot } from '../groups/store';
import { t } from '../i18n';
import type { ApiError } from '../auth/api';
import { guestLinkError } from './GuestLinkPanel';

/** The panel under the toolbar; the toolbar's "Share and export" button opens it. */
export function ExportPanel({ id, open, groupId, snap, refresh, canLink, isOwner = false }: { id: string; open: boolean; groupId: string; snap: GroupSnapshot; refresh: () => Promise<void>; canLink?: boolean; isOwner?: boolean }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const ready = canExport(snap);
  const guard = async (fn: () => Promise<void> | void) => {
    setFailed(null); setMsg(null);
    try { await fn(); } catch (e) {
      setFailed((e as ApiError | null)?.code === 'LIMIT_REACHED' ? guestLinkError(e, isOwner) : t('Could not share. Your data is unchanged. Try again.'));
    }
  };
  const labels = () => ({ coverage: t('Complete'), asOf: t('As of'), period: t('Period'), total: t('Total'), paid: t('Paid'), share: t('Share'), balance: t('Balance'), transfers: t('Suggested transfers'), disclaimer: t('Suggested only; no payment has been made.') });
  const summary = () => buildSummary(groupId, snap, Date.now(), labels());
  const settlementLabels = () => ({ heading: t('Settle up: {0}'), total: t('Total'), paidSuffix: t('paid {0}'), toSettle: t('To settle'), allSettled: t('All settled up'), viewLink: t('View balances') });
  // A link's token is only shown when it is made, so each share makes a fresh 30-day link.
  const settlement = async (withLink: boolean) => {
    let link: string | null = null;
    if (withLink) { const r = await call<{ token: string }>('v2CreateGuestLink', { groupId, ttlDays: 30 }); link = `${location.origin}/g/${r.token}`; }
    return buildSettlementText(groupId, snap, Date.now(), settlementLabels(), link);
  };
  return (
    <div id={id} className="tool-panel" hidden={!open}>
      <div className="stack">
        {!ready && <p role="status">{t('Export is available once every expense has loaded.')} <button type="button" className="btn secondary" onClick={() => void guard(refresh)}>{t('Refresh now')}</button></p>}
        <p>{t('Names and expenses are included. Receipts and invite links are not.')}</p>
        <button type="button" className="btn" disabled={!ready} onClick={() => void guard(() => { downloadCsv(buildCsv(groupId, snap, Date.now()), csvFileName(snap.group!.name, Date.now())); setMsg(t('CSV downloaded')); })}>{t('Download CSV')}</button>
        <button type="button" className="btn secondary" disabled={!ready} onClick={() => void guard(async () => { await navigator.clipboard.writeText(summary()); setMsg(t('Copied')); })}>{t('Copy summary')}</button>
        <button type="button" className="btn secondary" disabled={!ready} onClick={() => void guard(async () => { await navigator.clipboard.writeText(await settlement(false)); setMsg(t('Copied')); })}>{t('Copy settlement message')}</button>
        {canLink && <button type="button" className="btn secondary" disabled={!ready} onClick={() => void guard(async () => { await navigator.clipboard.writeText(await settlement(true)); setMsg(t('Copied, with a view-only link')); })}>{t('Copy with view-only link')}</button>}
        {typeof navigator !== 'undefined' && 'share' in navigator && (
          <button type="button" className="btn secondary" disabled={!ready} onClick={() => void guard(async () => { await navigator.share({ text: summary() }); })}>{t('Share summary')}</button>
        )}
        {msg && <p role="status">{msg}</p>}
        {failed && <p role="alert" className="error">{failed}</p>}
      </div>
    </div>
  );
}
