import { useEffect, useState } from 'react';
import { call } from '../auth/api';
import { t } from '../i18n';
import { serverMessage } from './ExpenseDialog';
import type { ApiError } from '../auth/api';
import { GUEST_LINK_LIMITS } from '../../../src/domain/groupCommands';

/** At the group's live-link cap, say what to do: only the owner can revoke other people's links. */
export function guestLinkError(e: unknown, isOwner: boolean): string {
  if ((e as ApiError | null)?.code !== 'LIMIT_REACHED') return serverMessage(e);
  return isOwner
    ? t('This group already has {0} active view-only links. Revoke one to make another.', [GUEST_LINK_LIMITS.maxActive])
    : t('This group already has {0} active view-only links. Ask the group owner to revoke one.', [GUEST_LINK_LIMITS.maxActive]);
}
import { OfflineReason, offlineProps } from '../components/OfflineHint';
import { useOnline } from '../components/useOnline';

interface GuestLinkInfo { linkId: string; mine: boolean; createdAt: number; expiresAt: number; revokedAt: number | null }
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** View-only report link for people without the app. The token is shown once; the list never has it. */
export function GuestLinkPanel({ groupId, isOwner = false }: { groupId: string; isOwner?: boolean }) {
  const online = useOnline();
  const [links, setLinks] = useState<GuestLinkInfo[] | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function load() {
    try { const r = await call<GuestLinkInfo[]>('v2ListGuestLinks', { groupId }); setLinks(Array.isArray(r) ? r : null); } catch { setLinks(null); }
  }
  useEffect(() => { void load(); }, [groupId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function create() {
    if (busy) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const r = await call<{ linkId: string; token: string; expiresAt: number }>('v2CreateGuestLink', { groupId, ttlDays: 30 });
      setFresh(`${location.origin}/g/${r.token}`); void load();
    } catch (e) { setError(guestLinkError(e, isOwner)); } finally { setBusy(false); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(fresh!); setNotice(t('Link copied.')); } catch { setNotice(t('Select the link and copy it.')); }
  }
  async function revoke(linkId: string) {
    if (busy) return;
    setBusy(true); setError(null); setNotice(null);
    try { await call('v2RevokeGuestLink', { groupId, linkId }); setNotice(t('The link no longer works.')); await load(); } catch (e) { setError(serverMessage(e)); } finally { setBusy(false); }
  }

  const active = (links ?? []).filter((l) => !l.revokedAt && l.expiresAt > Date.now());
  return (
    <div id="view-only-link" className="stack">
      <h3>{t('View-only link')}</h3>
      <div className="notice row warn" role="note">
        <p>{t('Anyone with this link can see the group\'s full report: balances and every expense, with its description, who paid and how it was split, until it expires or you turn it off.')}</p>
      </div>
      {/* Owner only (owner decision 11-12, enforced by the server); editors still see and turn off links they made before. */}
      {isOwner ? (
        <>
          <button type="button" className="btn secondary" disabled={busy} {...offlineProps(online, 'guest-link-offline')} onClick={() => { if (online) void create(); }}>{t('Create view-only link (30 days)')}</button>
          <OfflineReason id="guest-link-offline" />
        </>
      ) : <p className="hint">{t('Only the group owner can make view-only links.')}</p>}
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {fresh && (
        <div className="stack">
          <p>{t('Copy this link now. It cannot be shown again.')}</p>
          <input readOnly value={fresh} aria-label={t('View-only link')} onFocus={(e) => e.currentTarget.select()} />
          <button type="button" className="btn secondary" onClick={() => void copy()}>{t('Copy link')}</button>
        </div>
      )}
      {active.length > 0 && (
        <div className="stack">
          <h3>{t('Active view-only links')}</h3>
          <ul className="list">{active.map((l) => (
            <li key={l.linkId}>
              {t('created {0}', [day(l.createdAt)])} · {t('expires {0}', [day(l.expiresAt)])}{' '}
              <button type="button" className="btn secondary danger" disabled={busy} aria-label={t('Turn off link created {0}', [day(l.createdAt)])} onClick={() => void revoke(l.linkId)}>{t('Turn off this link')}</button>
            </li>
          ))}</ul>
        </div>
      )}
    </div>
  );
}
