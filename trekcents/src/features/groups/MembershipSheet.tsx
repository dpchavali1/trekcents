import { rememberMessage, tr, useLanguage } from '../../i18n/index';
// Leave a group, or (owner) remove a member. Previews the balance first; when it is not zero the money has to be
// resolved: settle, transfer to others, or write off. Resolution needs everyone affected to approve (Requests).
import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Chip, ChipRow, Heading, Notice } from '../../components/ui';
import type { MembershipPreview, PlanEntry } from '../../data/membershipActions';
import { cloudErrorMessage, reasonMessage } from '../../data/session';
import type { ResolutionMethod } from '../../domain/membershipCommands';
import { formatMoney } from '../../i18n/money';
import { useAppData } from '../app/AppData';
import { transferEntries } from './membershipModel';
import { space } from '../../theme';

export interface MembershipTarget { uid: string | null; name: string } // uid null: this account is leaving

type Phase = { kind: 'loading' } | { kind: 'ready'; preview: MembershipPreview } | { kind: 'done'; message: string; left: boolean; refreshOnLeave?: boolean } | { kind: 'error'; message: string };

export function MembershipSheet({
  groupId,
  role,
  target,
  onClose,
  onLeft,
  onChanged,
  onOpenRequests,
  onTransferOwnership,
}: {
  groupId: string;
  role: 'owner' | 'editor' | 'viewer';
  target: MembershipTarget | null;
  onClose: () => void;
  onLeft: () => void; // this account left: go back to the group list
  onChanged: () => void; // something was sent or applied: refresh the request indicator
  onOpenRequests: () => void;
  onTransferOwnership: () => void;
}) {
  useLanguage();
  const app = useAppData();
  const self = target?.uid == null;
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [method, setMethod] = useState<ResolutionMethod>('SETTLE');
  const [recipients, setRecipients] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const targetKey = target ? (target.uid ?? '') : null;
  const seq = useRef(0);

  // Mounted fresh per target (see key in GroupScreen), so the first load starts from the initial 'loading' state.
  async function load(keepProblem?: string, reset = true) {
    if (!target) return;
    const mine = ++seq.current;
    if (reset) { setPhase({ kind: 'loading' }); setProblem(keepProblem ?? null); }
    const r = await app.actions.previewMembership(groupId, target.uid ?? undefined);
    if (mine !== seq.current) return;
    if (!r.ok) return setPhase({ kind: 'error', message: cloudErrorMessage(r.code, r.reason) });
    setRecipients((prev) => prev.filter((id) => r.value.candidates.some((c) => c.participantId === id)));
    setPhase({ kind: 'ready', preview: r.value });
  }

  useEffect(() => {
    if (targetKey === null) return;
    // The preview is fetched from the server; state is set only after it answers.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(undefined, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey, groupId]);

  if (!target) return null;
  const name = target.name;

  async function finish(message: string, left: boolean) {
    setPhase({ kind: 'done', message, left });
    app.changed();
    onChanged();
    app.sync();
  }

  async function leaveOrRemove() {
    setBusy(true);
    setProblem(null);
    const r = self ? await app.actions.leaveGroup(groupId, role) : await app.actions.removeMember(groupId, target!.uid!);
    setBusy(false);
    if (!r.ok) return setProblem(cloudErrorMessage(r.code, r.reason));
    await finish(self ? tr("You left the group.") : rememberMessage("{0} was removed from the group.", [name]), self);
  }

  async function propose(preview: MembershipPreview) {
    setBusy(true);
    setProblem(null);
    const r = await app.actions.proposeResolution({
      groupId, targetUid: preview.targetUid, method, version: preview.version,
      ...(method === 'TRANSFER' && { recipientParticipantIds: recipients }),
    });
    setBusy(false);
    if (!r.ok) {
      if (r.code === 'CONFLICT') return void load(tr("The balances changed while you were looking. Check the new numbers and send again."));
      return setProblem(cloudErrorMessage(r.code, r.reason));
    }
    if (r.value.status === 'approved') await finish(self ? tr("Done. You left the group.") : rememberMessage("Done. {0} was removed from the group.", [name]), self);
    else await finish(tr("Sent for approval. Everyone affected has 7 days to agree. Follow it under Requests."), false);
  }

  async function deleteGroup() {
    setBusy(true);
    setProblem(null);
    const r = await app.actions.deleteGroup(groupId);
    setBusy(false);
    if (!r.ok) return setProblem(cloudErrorMessage(r.code, r.reason));
    // Not finish(): refreshing now would re-render GroupScreen as "isn't on this phone" and unmount this message.
    // leaveScreen() refreshes once we are on the way home.
    setPhase({ kind: 'done', message: tr("The group was deleted."), left: true, refreshOnLeave: true });
  }

  function leaveScreen() {
    onLeft();
    if (phase.kind === 'done' && phase.refreshOnLeave) {
      app.changed();
      onChanged();
      app.sync();
    }
  }

  const toggle = (id: string) => setRecipients((r) => (r.includes(id) ? r.filter((x) => x !== id) : [...r, id]));

  function body(preview: MembershipPreview) {
    const money = (m: number) => formatMoney(m, preview.currencyCode);
    const owes = preview.balanceMinor < 0;
    const abs = Math.abs(preview.balanceMinor);
    const blockers = new Set(preview.blockers);
    const entries: Pick<PlanEntry, 'fromName' | 'toName' | 'amountMinor'>[] = method === 'TRANSFER'
      ? transferEntries(preview.participantId, preview.balanceMinor, recipients).map((e) => ({
          fromName: e.from === preview.participantId ? preview.displayName : preview.candidates.find((c) => c.participantId === e.from)?.displayName ?? '?',
          toName: e.to === preview.participantId ? preview.displayName : preview.candidates.find((c) => c.participantId === e.to)?.displayName ?? '?',
          amountMinor: e.amountMinor,
        }))
      : preview.plan;
    const ready = method !== 'TRANSFER' || recipients.length > 0;
    return (
      <>
        <Body>
          {preview.balanceMinor === 0
            ? tr("{0} is settled up.", [preview.displayName])
            : owes
            ? tr("{0} owes the group {1}.", [preview.displayName, money(abs)])
            : tr("{0} is owed {1} by the group.", [preview.displayName, money(abs)])}
        </Body>

        {preview.blockers.length > 0 ? (
          <Body testID="membership-blockers-intro">{self
            ? (preview.blockers.length > 1 ? tr("You can't leave yet. Do these first:") : tr("You can't leave yet:"))
            : (preview.blockers.length > 1 ? tr("They can't be removed yet. Do these first:") : tr("They can't be removed yet:"))}</Body>
        ) : null}

        {blockers.has('OWNER_NOT_REMOVABLE') ? (
          <Notice tone="warn">{tr(reasonMessage('OWNER_NOT_REMOVABLE'))}</Notice>
        ) : null}

        {blockers.has('OWNER_MUST_TRANSFER') ? (
          preview.canDeleteGroup ? (
            <Notice tone="warn">
              <Body small>{tr("You're the only one in this group, so there is nobody to hand it to. You can delete the group, or invite someone and make them owner first.")}</Body>
              {confirmDelete ? (
                <>
                  <Body small>{tr("Delete this group and everything in it? This can't be undone.")}</Body>
                  <Button title={tr("Yes, delete group")} tone="danger" busy={busy} onPress={() => void deleteGroup()} testID="membership-delete-confirm" />
                </>
              ) : (
                <Button title={tr("Delete group")} tone="danger" onPress={() => setConfirmDelete(true)} testID="membership-delete" />
              )}
            </Notice>
          ) : preview.othersInGroup === 0 ? (
            <Notice tone="warn">
              <Body small>{tr("Nobody else is in this group now, so there is nobody to hand it to. Invite someone, make them owner, then leave. Or remove the group from this phone only.")}</Body>
            </Notice>
          ) : (
            <Notice tone="warn">
              <Body small>{tr("You are the only owner. Make someone else the owner before you leave. They have to accept under Requests.")}</Body>
              <Button title={tr("Make someone else owner")} tone="secondary" onPress={onTransferOwnership} testID="membership-transfer" />
            </Notice>
          )
        ) : null}

        {blockers.has('PENDING_REQUESTS') ? (
          <Notice tone="warn">
            <Body small>{tr("A request about this person is still waiting for answers. Finish or cancel it first.")}</Body>
            {blockers.has('BALANCE_NOT_ZERO') ? <Body small>{tr("After that, the balance of {0} also has to be cleared.", [money(abs)])}</Body> : null}
            <Button title={tr("Open requests")} tone="secondary" onPress={onOpenRequests} testID="membership-open-requests" />
          </Notice>
        ) : null}

        {blockers.has('CHANGES_SAVED_COSTS') ? (
          <Notice tone="warn"><Body small testID="membership-saved-costs">{tr(reasonMessage('CHANGES_SAVED_COSTS'))}</Body></Notice>
        ) : null}

        {blockers.has('BALANCE_NOT_ZERO') && !blockers.has('PENDING_REQUESTS') ? (
          <>
            <Notice tone="info">{self
              ? tr("Your balance has to be zero before you leave. Choose how to clear it. Everyone affected must approve.")
              : tr("This balance has to be zero before they can be removed. Choose how to clear it. Everyone affected must approve.")}</Notice>
            <ChipRow>
              <Chip label={tr("Settle")} selected={method === 'SETTLE'} onPress={() => setMethod('SETTLE')} testID="resolve-settle" />
              <Chip label={tr("Transfer")} selected={method === 'TRANSFER'} onPress={() => setMethod('TRANSFER')} testID="resolve-transfer" />
              <Chip label={tr("Write off")} selected={method === 'WRITE_OFF'} onPress={() => setMethod('WRITE_OFF')} testID="resolve-writeoff" />
            </ChipRow>
            <Body small muted>{method === 'SETTLE'
              ? tr("Settle: the payments below were made outside the app. They are recorded and the other person confirms.")
              : method === 'TRANSFER'
              ? tr("Transfer: the balance moves to the people you pick, in equal shares.")
              : tr("Write off: the amount owed is forgiven. Nobody pays anyone.")}</Body>
            {method === 'TRANSFER' ? (
              <>
                <Heading level={3}>{tr("Move the balance to")}</Heading>
                {preview.candidates.length === 0 ? <Body muted>{tr("There is nobody else in this group to take it.")}</Body> : (
                  <ChipRow>
                    {preview.candidates.map((c) => (
                      <Chip key={c.participantId} label={c.hasAccount ? c.displayName : `${c.displayName} · ${tr("no app yet")}`} selected={recipients.includes(c.participantId)} onPress={() => toggle(c.participantId)} testID={`recipient-${c.participantId}`} />
                    ))}
                  </ChipRow>
                )}
              </>
            ) : null}
            {entries.length > 0 ? (
              <View style={{ gap: space.xs }} testID="resolution-entries">
                <Heading level={3}>{method === 'WRITE_OFF' ? tr("Written off") : tr("What will be recorded")}</Heading>
                {entries.map((e, i) => <Body key={i}>{tr("{0} pays {1} {2}", [e.fromName, e.toName, money(e.amountMinor)])}</Body>)}
              </View>
            ) : null}
            <Button
              title={tr("Send for approval")}
              busy={busy}
              disabled={!ready}
              onPress={() => void propose(preview)}
              testID="resolution-send"
            />
          </>
        ) : null}

        {preview.canLeaveNow ? (
          <Button
            title={self ? tr("Leave group") : rememberMessage("Remove {0}", [name])}
            tone="danger"
            busy={busy}
            onPress={() => void leaveOrRemove()}
            testID="membership-confirm"
          />
        ) : null}
        <Body small muted>{self ? tr("What you added stays in the group's history. You can't add to it any more.") : tr("What they added stays in the group's history. They won't be in new expenses.")}</Body>
      </>
    );
  }

  return (
    <Sheet visible onClose={phase.kind === 'done' && phase.left ? leaveScreen : onClose} title={self ? tr("Leave group") : rememberMessage("Remove {0}", [name])} testID="membership-sheet">
      {phase.kind === 'loading' ? <Body muted>{tr("Checking balances…")}</Body> : null}
      {phase.kind === 'error' ? (
        <>
          <Notice tone="bad">{phase.message}</Notice>
          <Button title={tr("Try again")} tone="secondary" onPress={() => void load()} />
        </>
      ) : null}
      {phase.kind === 'ready' ? body(phase.preview) : null}
      {phase.kind === 'done' ? (
        <>
          <Notice tone="good">{phase.message}</Notice>
          <Button title={tr("OK")} onPress={phase.left ? leaveScreen : onClose} testID="membership-done" />
        </>
      ) : null}
      {problem ? <Notice tone="bad">{problem}</Notice> : null}
    </Sheet>
  );
}
