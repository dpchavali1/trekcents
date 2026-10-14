// Settlement requests for one group (mirrors the phone's inbox). Requests are reminders only: "Record payment" hands the amount to
// the normal repayment confirmation and nothing is recorded until the person confirms it there.
import { useCallback, useEffect, useState } from 'react';
import type { SettlementRequestView } from '../../../src/domain/settlementRequestCommands';
import type { Transfer } from '../../../src/domain/settle';
import { dismissSettlementRequest, listSettlementRequests } from '../groups/settlementRequests';
import { t } from '../i18n';

export interface RequestState { incoming: SettlementRequestView[]; sent: SettlementRequestView[]; reload: () => Promise<void>; forget: (id: string) => void }

/** Loads this group's open requests; refreshes when the tab comes back to the foreground. */
export function useSettlementRequests(groupId: string, enabled: boolean): RequestState {
  const [incoming, setIncoming] = useState<SettlementRequestView[]>([]);
  const [sent, setSent] = useState<SettlementRequestView[]>([]);
  const reload = useCallback(async () => {
    if (!enabled) return;
    try {
      const r = await listSettlementRequests();
      setIncoming(r.incoming.filter((x) => x.groupId === groupId));
      setSent(r.sent.filter((x) => x.groupId === groupId));
    } catch { /* keep what is shown; the next refresh tries again */ }
  }, [enabled, groupId]);
  useEffect(() => {
    void reload();
    if (!enabled) return;
    const onVisible = () => { if (document.visibilityState === 'visible') void reload(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [reload, enabled]);
  const forget = useCallback((id: string) => { setIncoming((l) => l.filter((x) => x.requestId !== id)); setSent((l) => l.filter((x) => x.requestId !== id)); }, []);
  return { incoming, sent, reload, forget };
}

export function SettlementRequests({ state, groupId, currency, canWrite, names, money, onAct, onNotice }: {
  state: RequestState; groupId: string; currency: string; canWrite: boolean;
  names: Map<string, string>; money: (minor: number) => string;
  onAct: (transfer: Transfer) => void; onNotice: (m: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  if (state.incoming.length === 0 && state.sent.length === 0) return null;
  const name = (id: string) => names.get(id) ?? '';
  const dismiss = async (id: string) => {
    setBusy(id);
    try { await dismissSettlementRequest(groupId, id); state.forget(id); }
    catch { onNotice(t('Could not dismiss the request. Try again.')); }
    finally { setBusy(null); }
  };
  return (
    <section className="card stack full" aria-label={t('Payment requests')}>
      <h2>{t('Payment requests')}</h2>
      {state.incoming.map((r) => (
        <div key={r.requestId} className="stack" role="group" aria-label={t('{0} asked for {1}', [name(r.toParticipantId), money(r.amountMinor)])}>
          <p>{t('{0} asked for {1}. This is only a request: nothing changes until a payment is recorded.', [name(r.toParticipantId), money(r.amountMinor)])}</p>
          <div className="account-actions">
            {canWrite && r.currencyCode === currency && (
              <button type="button" className="btn secondary" onClick={() => onAct({ fromParticipantId: r.fromParticipantId, toParticipantId: r.toParticipantId, amountMinor: r.amountMinor })}>{t('Record payment')}</button>
            )}
            <button type="button" className="btn secondary" disabled={busy === r.requestId} onClick={() => void dismiss(r.requestId)}>{t('Dismiss')}</button>
          </div>
        </div>
      ))}
      {state.sent.map((r) => (
        <div key={r.requestId} className="stack" role="group" aria-label={t('You asked {0} for {1}', [name(r.fromParticipantId), money(r.amountMinor)])}>
          <p>{t('You asked {0} for {1}. Waiting for a recorded payment.', [name(r.fromParticipantId), money(r.amountMinor)])}</p>
          <div className="account-actions">
            <button type="button" className="btn secondary" disabled={busy === r.requestId} onClick={() => void dismiss(r.requestId)}>{t('Withdraw')}</button>
          </div>
        </div>
      ))}
    </section>
  );
}
