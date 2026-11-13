import { useState } from 'react';
import { LINK_CANCELLED, shareableGuestLink } from '../groups/guestLinkReuse';
import { useSession } from '../auth/session';
import { buildCsv, buildSettlementText, buildSummary, canExport, csvFileName, downloadCsv } from '../groups/exportFile';
import type { GroupSnapshot } from '../groups/store';
import { t } from '../i18n';
import type { ApiError } from '../auth/api';
import { guestLinkError } from './GuestLinkPanel';

/** The panel under the toolbar; the toolbar's "Share and export" button opens it. */
export function ExportPanel({ id, open, groupId, snap, refresh, canLink, isOwner = false }: { id: string; open: boolean; groupId: string; snap: GroupSnapshot; refresh: () => Promise<void>; canLink?: boolean; isOwner?: boolean }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [manual, setManual] = useState<string | null>(null);
  // Set while a new view-only link waits for the person to confirm after reading the warning.
  const [asking, setAsking] = useState<((yes: boolean) => void) | null>(null);
  const askNewLink = () => new Promise<boolean>((resolve) => setAsking(() => resolve));
  const answer = (yes: boolean) => { const resolve = asking; setAsking(null); resolve?.(yes); };
  const session = useSession();
  const ready = canExport(snap);
  const guard = async (fn: () => Promise<void> | void) => {
    setFailed(null); setMsg(null); setManual(null);
    try { await fn(); } catch (e) {
      if ((e as ApiError | null)?.code === LINK_CANCELLED) return;
      setFailed((e as ApiError | null)?.code === 'LIMIT_REACHED' ? guestLinkError(e, isOwner) : t('Could not share. Your data is unchanged. Try again.'));
    }
  };
  const labels = () => ({ coverage: t('Complete'), asOf: t('As of'), period: t('Period'), total: t('Total'), paid: t('Paid'), share: t('Share'), balance: t('Balance'), transfers: t('Suggested payments'), disclaimer: t('Suggested only. MoniSplit never moves money.') });
  const summary = () => buildSummary(groupId, snap, Date.now(), labels());
  const settlementLabels = () => ({ heading: t('Settle up: {0}'), total: t('Total'), paidSuffix: t('paid {0}'), toSettle: t('To settle'), allSettled: t('All settled up'), viewLink: t('View balances') });
  // Reuses a still-live link this tab made (guestLinkReuse), so repeated copies don't spend the group's link allowance.
  const settlement = async (withLink: boolean) => {
    const uid = session.state.status === 'in' ? session.state.session.uid : null;
    if (withLink && !uid) throw new Error('not signed in');
    const link = withLink ? await shareableGuestLink(uid!, groupId, location.origin, Date.now(), askNewLink) : null;
    return buildSettlementText(groupId, snap, Date.now(), settlementLabels(), link);
  };
  // If the clipboard refuses, the text is shown to select and copy by hand (a link it holds stays held for reuse).
  const copy = async (text: string, done: string) => {
    setManual(null);
    try { await navigator.clipboard.writeText(text); setMsg(done); } catch { setManual(text); }
  };
  return (
    <div id={id} className="tool-panel" hidden={!open}>
      <div className="stack">
        {!ready && <p role="status">{t('Export is available once every expense has loaded.')} <button type="button" className="btn secondary" onClick={() => void guard(refresh)}>{t('Refresh now')}</button></p>}
        <p>{t('Names and expenses are included. Receipts and invite links are not.')}</p>
        <button type="button" className="btn" disabled={!ready} onClick={() => void guard(() => { downloadCsv(buildCsv(groupId, snap, Date.now()), csvFileName(snap.group!.name, Date.now())); setMsg(t('CSV downloaded')); })}>{t('Download CSV')}</button>
        <button type="button" className="btn secondary" disabled={!ready} onClick={() => void guard(async () => { await copy(summary(), t('Copied')); })}>{t('Copy summary')}</button>
        <button type="button" className="btn secondary" disabled={!ready} onClick={() => void guard(async () => { await copy(await settlement(false), t('Copied')); })}>{t('Copy settlement message')}</button>
        {canLink && <button type="button" className="btn secondary" disabled={!ready} onClick={() => void guard(async () => { await copy(await settlement(true), t('Copied, with a view-only link')); })}>{t('Copy with view-only link')}</button>}
        {asking && (
          <div className="notice row warn" role="group" aria-label={t('View-only link')}>
            <p>{t('Anyone with this link can see the group\'s full report: balances and every expense, with its description, who paid and how it was split, until it expires or you turn it off.')}</p>
            <p>{t('expires {0}', [new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)])}</p>
            <button type="button" className="btn" onClick={() => answer(true)}>{t('Make link and copy')}</button>
            <button type="button" className="btn secondary" onClick={() => answer(false)}>{t('Cancel')}</button>
          </div>
        )}
        {typeof navigator !== 'undefined' && 'share' in navigator && (
          <button type="button" className="btn secondary" disabled={!ready} onClick={() => void guard(async () => { await navigator.share({ text: summary() }); })}>{t('Share summary')}</button>
        )}
        {manual != null && (
          <div className="stack">
            <p role="alert">{t('Could not copy. Select the message below and copy it.')}</p>
            <textarea readOnly rows={6} value={manual} aria-label={t('Message to copy')} onFocus={(e) => e.currentTarget.select()} />
          </div>
        )}
        {msg && <p role="status">{msg}</p>}
        {failed && <p role="alert" className="error">{failed}</p>}
      </div>
    </div>
  );
}
