import { errorMessage, rememberMessage, tr, useLanguage } from '../../i18n/index';
// The group's requests inbox: what needs my answer, what I started, what is waiting on others, and recent results.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Card, Heading, Notice } from '../../components/ui';
import type { RequestList, RequestView } from '../../data/membershipActions';
import type { CloudResult } from '../../data/session';
import { cloudErrorMessage } from '../../data/session';
import { formatMoney } from '../../i18n/money';
import { useAppData } from '../app/AppData';
import { reviewLines } from '../../domain/requestReview';
import { requestBuckets } from './membershipModel';
import { space } from '../../theme';

const POLL_MS = 60_000;

// Cheap indicator: one small call when the group opens, then once a minute while it stays open.
export function useRequests(groupId: string, enabled: boolean) {
  const app = useAppData();
  const [list, setList] = useState<RequestList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { actions, uid } = app;
  // Responses can arrive out of order (a slow poll vs. the reload after the owner flips approval): only a response to
  // a request issued after the last one applied may replace the list, so an older read never undoes a newer one.
  const issued = useRef(0);
  const applied = useRef(0);
  const fetchList = useCallback(async (isLive: () => boolean = () => true) => {
    const mine = ++issued.current;
    const r = await actions.listRequests(groupId);
    if (!isLive() || mine < applied.current) return;
    applied.current = mine;
    if (r.ok) { setList(r.value); setError(null); } else setError(cloudErrorMessage(r.code, r.reason));
  }, [actions, groupId]);
  const reload = useCallback(async () => {
    if (!enabled || !uid) return;
    await fetchList();
  }, [fetchList, uid, enabled]);
  useEffect(() => {
    if (!enabled || !uid) return;
    let live = true;
    const pull = () => fetchList(() => live);
    void pull();
    const timer = setInterval(() => void pull(), POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, [fetchList, uid, enabled]);
  // A request that was waiting and no longer is (confirmed, declined, cancelled, expired) may have changed the ledger: refresh.
  const waiting = useRef<Set<string>>(new Set());
  const { changed } = app;
  useEffect(() => {
    if (!list) return;
    const now = new Set((list.requests ?? []).filter((r) => r.status === 'pending').map((r) => r.requestId));
    const resolved = [...waiting.current].some((id) => !now.has(id));
    waiting.current = now;
    if (resolved) changed();
  }, [list, changed]);
  const buckets = requestBuckets(list, uid);
  return { list, error, reload, needsVote: buckets.vote.length, pending: buckets.vote.length + buckets.mine.length + buckets.waiting.length };
}

function title(r: RequestView): string {
  const p = r.payload;
  const who = (p.participantId && p.names?.[p.participantId]) || tr("a member");
  switch (r.kind) {
    case 'REMOVAL': return p.mode === 'leave' ? rememberMessage("{0} wants to leave", [who]) : rememberMessage("Remove {0}", [who]);
    case 'OWNER_TRANSFER': return p.successorName ? rememberMessage("Hand over ownership to {0}", [p.successorName]) : tr("Hand over ownership");
    case 'OWNER_TAKEOVER': return p.successorName ? rememberMessage("{0} asks to take over as owner", [p.successorName]) : tr("Take over as owner");
    case 'EXPENSE_DELETE': return rememberMessage("Delete “{0}”", [p.summary?.description ?? '']);
    case 'EXPENSE_UPDATE': return rememberMessage("Change “{0}”", [p.summary?.description ?? '']);
    case 'EXPENSE_CREATE': {
      const e = p.expense;
      const pay = p.review?.payment;
      if (pay?.senderName && pay.receiverName) return rememberMessage("{0} says they paid {1}", [pay.senderName, pay.receiverName]);
      const from = e?.payerParticipantId && p.names?.[e.payerParticipantId];
      const to = e?.explicitParticipantIds?.length === 1 && p.names?.[e.explicitParticipantIds[0]];
      if (from && to) return rememberMessage("{0} says they paid {1}", [from, to]);
      return rememberMessage("Add “{0}”", [p.summary?.description ?? e?.description ?? '']);
    }
    case 'EXPENSE_RESTORE': return rememberMessage("Restore “{0}”", [p.summary?.description ?? '']);
    case 'PARTICIPANT_CHANGE': return rememberMessage("Change when {0} shares costs", [p.summary?.description ?? '']);
  }
}

function detail(r: RequestView, fallbackCode: string): string[] {
  const p = r.payload;
  const money = (m: number) => formatMoney(m, p.currencyCode ?? fallbackCode);
  const money2 = (m: number, code: string) => formatMoney(m, code);
  const lines: string[] = [];
  if (r.kind === 'REMOVAL' && p.entries) {
    const method = p.method === 'TRANSFER' ? tr("Transfer") : p.method === 'WRITE_OFF' ? tr("Write off") : tr("Settle");
    lines.push(method);
    for (const e of p.entries) lines.push(tr("{0} pays {1} {2}", [p.names?.[e.from] ?? '?', p.names?.[e.to] ?? '?', money(e.amountMinor)]));
  }
  lines.push(...reviewLines(p.review, r.kind === 'EXPENSE_DELETE', fallbackCode, tr, money2));
  if (r.kind === 'EXPENSE_CREATE' && r.status === 'pending') {
    const to = p.expense?.explicitParticipantIds?.length === 1 ? p.names?.[p.expense.explicitParticipantIds[0]] : undefined;
    if (to) lines.push(tr("Waiting for {0} to confirm", [to]));
  }
  if (p.summary && !p.review) lines.push(`${p.summary.description} · ${money(p.summary.amountMinor)}`);
  return lines;
}

const statusLabel = (s: RequestView['status']) => ({
  pending: tr("Waiting"), approved: tr("Approved"), rejected: tr("Rejected"), cancelled: tr("Cancelled"), expired: tr("Expired"), stale: tr("Out of date"),
})[s];

export function RequestsSheet({ requests, currencyCode, onClose, onChanged }: {
  currencyCode: string; requests: ReturnType<typeof useRequests>; onClose: () => void; onChanged: () => void;
}) {
  useLanguage();
  const app = useAppData();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const b = requestBuckets(requests.list, app.uid);

  // `kind` picks the confirmation: an approval may finish the request or still wait for others.
  async function act(id: string, kind: 'approve' | 'reject' | 'cancel', work: () => Promise<CloudResult<unknown>>) {
    setBusy(id); setProblem(null); setDone(null);
    const r = await work();
    setBusy(null);
    const status = r.ok ? (r.value as RequestView | undefined)?.status : undefined;
    // REQUEST_CLOSED: it was answered, cancelled, expired or went out of date meanwhile; the reload below drops it from "Needs your answer".
    if (!r.ok) setProblem(errorMessage(cloudErrorMessage(r.code, r.reason)));
    // An approval the server could not apply (the group changed since the request) closes it as stale: say so, not nothing.
    else if (status === 'stale') setProblem(tr("That request no longer applies because the group changed since it was made, so nothing was changed."));
    else setDone(kind === 'cancel' ? tr("Request cancelled. Nothing was changed.")
      : kind === 'reject' ? tr("Rejected. Nothing was changed.")
      : status === 'approved' ? tr("Approved. The change is done.")
      : tr("Your approval is recorded. It still waits for the others to answer."));
    await requests.reload();
    if (r.ok) { app.changed(); onChanged(); }
  }

  const card = (r: RequestView, actions?: React.ReactNode) => (
    <Card key={r.requestId}>
      <View style={{ gap: 6 }} testID={`request-${r.requestId}`}>
        <Body style={{ fontWeight: '700' }}>{title(r)}</Body>
        {detail(r, currencyCode).map((l, i) => <Body key={i} small muted>{l}</Body>)}
        <Body small muted>{r.status === 'pending'
          ? tr("{0} of {1} approved", [r.votes.filter((v) => v.vote === 'approve').length, r.votes.length])
          : statusLabel(r.status)}</Body>
        {actions}
      </View>
    </Card>
  );

  const section = (label: string, rows: RequestView[], actions?: (r: RequestView) => React.ReactNode) =>
    rows.length ? <><Heading level={3}>{label}</Heading>{rows.map((r) => card(r, actions?.(r)))}</> : null;

  const empty = !requests.list || (b.vote.length + b.mine.length + b.waiting.length + b.closed.length === 0);
  return (
    <Sheet visible title={tr("Requests")} onClose={onClose} testID="requests-sheet">
      {requests.error ? <Notice tone="bad">{requests.error}</Notice> : null}
      {problem ? <Notice tone="bad">{problem}</Notice> : null}
      {done ? <View testID="requests-done"><Notice tone="good" announce={done}>{done}</Notice></View> : null}
      {section(tr("Needs your answer"), b.vote, (r) => (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button title={tr("Approve")} busy={busy === r.requestId} onPress={() => void act(r.requestId, 'approve', () => app.actions.respondToRequest(r.requestId, true))} style={{ flex: 1 }} testID={`approve-${r.requestId}`} />
          <Button title={tr("Reject")} tone="secondary" busy={busy === r.requestId} onPress={() => void act(r.requestId, 'reject', () => app.actions.respondToRequest(r.requestId, false))} style={{ flex: 1 }} testID={`reject-${r.requestId}`} />
        </View>
      ))}
      {section(tr("Started by you"), b.mine, (r) => (
        <Button title={tr("Cancel request")} tone="secondary" busy={busy === r.requestId} onPress={() => void act(r.requestId, 'cancel', () => app.actions.cancelRequest(r.requestId))} testID={`cancel-${r.requestId}`} />
      ))}
      {section(tr("Waiting on others"), b.waiting)}
      {section(tr("Recent"), b.closed)}
      {empty ? <Body muted>{tr("No requests right now.")}</Body> : null}
    </Sheet>
  );
}
