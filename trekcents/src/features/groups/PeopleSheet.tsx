import { rememberMessage, errorMessage, tr, useLanguage } from '../../i18n/index';
// "View people" (spec 2.4, 3.3): who shares from when, rename (audited on
// the server), "Share earlier costs too" for late joiners, and each
// person's own upload state with Try again / Discard after a refusal.
import React, { useEffect, useRef, useState } from 'react';
import { Share, View } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { StatusBadge } from '../../components/StatusBadge';
import { Body, Button, Field, Notice } from '../../components/ui';
import type { ParticipantView } from '../../data/repo';
import { apiBaseUrl } from '../../data/cloud';
import { cloudErrorMessage } from '../../data/session';
import { hasLeftGroup } from './membershipModel';
import { effectiveFrom } from '../../domain/allocate';
import { compareDates, todayIn, type LocalDate } from '../../domain/dates';
import { LIMITS } from '../../domain/groupCommands';
import { inviteLink } from '../../domain/joinInput';
import type { ParticipantDoc } from '../../domain/schema';
import { useTheme, space } from '../../theme';
import { useAppData } from '../app/AppData';
import { dayLabel } from '../format';
import { claimantName, type Claims } from './useClaims';
import { withParticipantLabels } from '../../domain/participantLabels';

export function PeopleSheet({
  visible,
  groupId,
  groupName,
  people,
  accountingStartDate,
  today,
  timeZone,
  readOnly,
  canLink,
  isOwner,
  claims,
  onRemove,
  onShareEarlier,
  onAddPerson,
  onClose,
}: {
  visible: boolean;
  groupId: string;
  groupName: string;
  people: readonly ParticipantView[];
  accountingStartDate: LocalDate;
  today: LocalDate;
  timeZone: string;
  readOnly: boolean;
  // A shared group this account is still in: people can say which one they are.
  canLink: boolean;
  isOwner: boolean;
  claims: Claims;
  onRemove: (uid: string, name: string) => void;
  onShareEarlier: (p: ParticipantDoc) => void;
  onAddPerson: () => void;
  onClose: () => void;
}) {
  useLanguage();
  const app = useAppData();
  const { reload } = claims;
  // Claims are polled; opening the sheet is when the owner is most likely to act on one.
  useEffect(() => { if (visible) void reload(); }, [visible, reload]);
  const docs = withParticipantLabels(people.map((v) => v.participant));
  const myLinked = docs.find((p) => !!app.uid && p.claimedByUid === app.uid)?.participantId ?? null;
  return (
    <Sheet
      visible={visible}
      title={tr("People")}
      onClose={onClose}
      testID="people-sheet"
      footer={readOnly ? null : <Button title={tr("Add person")} icon="userPlus" tone="secondary" onPress={onAddPerson} testID="people-add" />}
    >
      {isOwner && !readOnly && canLink && docs.some((p) => p.isActive && !p.claimedByUid && !hasLeftGroup(p)) ? (
        <Notice tone="info">
          <Body small testID="people-invite-hint">{tr("Send each person their own link with Invite under their name. It joins them as that person, so you don't have to confirm who they are.")}</Body>
        </Notice>
      ) : null}
      {people.map((v) => (
        <PersonRow
          key={v.participant.participantId}
          view={v}
          groupId={groupId}
          groupName={groupName}
          accountingStartDate={accountingStartDate}
          today={today}
          timeZone={timeZone}
          readOnly={readOnly}
          canLink={canLink}
          isOwner={isOwner}
          claims={claims}
          docs={docs}
          myLinked={myLinked}
          onRemove={onRemove}
          onShareEarlier={onShareEarlier}
        />
      ))}
    </Sheet>
  );
}

function PersonRow({
  view,
  groupId,
  groupName,
  accountingStartDate,
  today,
  timeZone,
  readOnly,
  canLink,
  isOwner,
  claims,
  docs,
  myLinked,
  onRemove,
  onShareEarlier,
}: {
  view: ParticipantView;
  groupId: string;
  groupName: string;
  accountingStartDate: LocalDate;
  today: LocalDate;
  timeZone: string;
  readOnly: boolean;
  canLink: boolean;
  isOwner: boolean;
  claims: Claims;
  docs: readonly ParticipantDoc[];
  myLinked: string | null;
  onRemove: (uid: string, name: string) => void;
  onShareEarlier: (p: ParticipantDoc) => void;
}) {
  const app = useAppData();
  const t = useTheme();
  const p = view.participant;
  const shown = docs.find((d) => d.participantId === p.participantId)?.displayName ?? p.displayName;
  const [renaming, setRenaming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const opId = useRef<string>('');
  const from = effectiveFrom(p, accountingStartDate);
  const late = compareDates(from, accountingStartDate) > 0;

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      app.changed();
      app.sync();
      return true;
    } catch (e) {
      setError(rememberMessage("Couldn't save on this phone: {0}", [errorMessage((e as Error).message)]));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const isMe = !!app.uid && p.claimedByUid === app.uid;
  const waitingForOwner = claims.myPending === p.participantId;
  const proposedToMe = claims.myProposal === p.participantId;
  const claimants = isOwner ? claims.waiting.filter((m) => m.pendingParticipantId === p.participantId) : [];
  async function link(participantId: string | null) {
    setBusy(true);
    setError(null);
    const r = await app.actions.linkSelf(groupId, participantId);
    setBusy(false);
    if (!r.ok) return setError(cloudErrorMessage(r.code));
    claims.adopt(r.value);
    app.changed();
  }

  // One link for this person; a new one revokes the last (kept only while this sheet is open). Opening it links them
  // at once, so the share text says who it is for.
  const [lastInvite, setLastInvite] = useState<string | null>(null);
  async function invitePerson() {
    setBusy(true);
    setError(null);
    const r = await app.actions.createInvite(groupId, { participantId: p.participantId, ttlHours: 24 });
    if (!r.ok) {
      setBusy(false);
      return setError(cloudErrorMessage(r.code));
    }
    if (lastInvite) await app.actions.revokeInvite(groupId, lastInvite);
    setLastInvite(r.value.inviteId);
    setBusy(false);
    Share.share({ message: tr("Hi {0}, join “{1}” on MoniSplit as yourself (works for 24 hours): {2}", [p.displayName, groupName, inviteLink(r.value.token, apiBaseUrl())]) });
  }

  async function resolve(targetUid: string, approve: boolean) {
    setBusy(true);
    setError(null);
    const r = await app.actions.resolveClaim(groupId, targetUid, approve);
    setBusy(false);
    if (!r.ok) setError(cloudErrorMessage(r.code));
    await claims.reload();
    app.changed();
    app.sync();
  }

  async function saveName() {
    const name = (renaming ?? '').trim();
    if (!name) return setError(rememberMessage("Enter a name."));
    if (name.length > LIMITS.participantName) return setError(rememberMessage("Keep it under {0} characters.", [LIMITS.participantName]));
    if (name === p.displayName) return setRenaming(null);
    if (await run(() => app.repo.updateParticipant(app.uid!, groupId, { participantId: p.participantId, displayName: name }, opId.current))) {
      setRenaming(null);
    }
  }

  return (
    <View style={{ gap: 6, paddingVertical: space.sm, borderBottomWidth: 1, borderBottomColor: t.line }} testID={`person-${p.participantId}`}>
      <Body style={{ fontWeight: '700' }}>{shown + (isMe ? tr(' (you)') : '') + (claims.ownerIds.includes(p.participantId) ? tr(" (owner)") : '') + (!p.isActive ? tr(" (no longer sharing)") : hasLeftGroup(p) ? tr(" (left)") : '')}</Body>
      <Body small muted>{late ? tr("Shares from {0}", [dayLabel(from, today)]) : tr("Shares from the start of the group")}</Body>
      {view.status !== 'SYNCED' ? <StatusBadge status={view.status} /> : null}
      {/* Right under the name, so an owner finds it: their own link links them at once, with no claim to confirm. */}
      {isOwner && !readOnly && p.isActive && !p.claimedByUid && !hasLeftGroup(p) && view.status === 'SYNCED' ? (
        <View style={{ flexDirection: 'row' }}>
          <Button title={lastInvite ? tr("Send {0} a new link", [shown]) : tr("Invite {0}", [shown])} icon="share" tone="secondary" size="sm" busy={busy} onPress={invitePerson} testID={`person-${p.participantId}-invite`} />
        </View>
      ) : null}

      {view.status === 'NEEDS_ATTENTION' && view.attentionOperationId ? (
        <Notice tone="bad">
          <Body small>{view.reason ? errorMessage(view.reason) : tr("The server did not accept this change.")}</Body>
          {confirmDiscard ? (
            <View style={{ gap: space.sm }}>
              <Body small>{tr("Your change to this person is discarded and everyone else’s version is kept. This can’t be undone.")}</Body>
              <Button title={tr("Discard my change")} tone="danger" busy={busy} onPress={() => run(() => app.repo.useLatest(app.uid!, view.attentionOperationId!))} testID={`person-${p.participantId}-discard-yes`} />
              <Button title={tr("Keep my change")} tone="secondary" onPress={() => setConfirmDiscard(false)} />
            </View>
          ) : (
            <View style={{ gap: space.sm }}>
              <Button title={tr("Try again")} tone="secondary" busy={busy} onPress={() => run(() => app.repo.retryOperation(app.uid!, view.attentionOperationId!, { rebase: true }))} testID={`person-${p.participantId}-retry`} />
              <Button title={tr("Discard my change")} tone="secondary" onPress={() => setConfirmDiscard(true)} testID={`person-${p.participantId}-discard`} />
            </View>
          )}
        </Notice>
      ) : null}

      {waitingForOwner ? (
        <Notice tone="info">
          <Body small>{tr("Waiting for the owner to confirm this is you.")}</Body>
          {/* Re-sending the current link (or none) clears the waiting claim and keeps that link. */}
          <Button title={tr("Cancel request")} tone="quiet" size="sm" busy={busy} onPress={() => link(myLinked)} testID={`person-${p.participantId}-cancel-claim`} />
        </Notice>
      ) : null}
      {proposedToMe ? (
        <Notice tone="info">
          <Body small>{tr("The owner says you are {0}. Is that right?", [shown])}</Body>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            <Button title={tr("Yes, that’s me")} size="sm" busy={busy} onPress={() => link(p.participantId)} style={{ flexGrow: 1 }} testID={`person-${p.participantId}-accept`} />
            <Button title={tr("Not me")} tone="secondary" size="sm" disabled={busy} onPress={() => link(myLinked)} style={{ flexGrow: 1 }} testID={`person-${p.participantId}-decline`} />
          </View>
        </Notice>
      ) : null}
      {claimants.map((m) => {
        const name = claimantName(m, docs);
        const joined = dayLabel(todayIn(timeZone, new Date(m.joinedAt)), today);
        return (
          <Notice key={m.uid} tone="info">
            <Body small>{name
              ? tr("{0} says they are {1}.", [name, shown])
              : tr("A member who joined {0} says they are {1}.", [joined, shown])}</Body>
            {/* The join day helps tell an old member from someone who just came in through a forwarded link (review 11-12 #6). */}
            {name ? <Body small muted testID={`person-${p.participantId}-claim-joined-${m.uid}`}>{tr("Joined the group {0}.", [joined])}</Body> : null}
            <Body small muted>{tr("Approve only if you know it’s them. Their account will be {0} in this group.", [shown])}</Body>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
              <Button title={tr("Approve")} size="sm" busy={busy} onPress={() => resolve(m.uid, true)} style={{ flexGrow: 1 }} testID={`person-${p.participantId}-approve-${m.uid}`} />
              <Button title={tr("Reject")} tone="secondary" size="sm" disabled={busy} onPress={() => resolve(m.uid, false)} style={{ flexGrow: 1 }} testID={`person-${p.participantId}-reject-${m.uid}`} />
            </View>
          </Notice>
        );
      })}
      {/* Viewers can't claim anyone (only drop their own link); a claim already waiting shows Cancel above instead. */}
      {canLink && view.status === 'SYNCED' && (isMe || (!p.claimedByUid && !readOnly && !waitingForOwner && !proposedToMe)) ? (
        <Button
          title={isMe ? tr('This isn’t me') : tr('This is me')}
          tone="quiet"
          size="sm"
          busy={busy}
          onPress={() => link(isMe ? null : p.participantId)}
          testID={`person-${p.participantId}-${isMe ? 'unlink' : 'link'}`}
        />
      ) : null}
      {isOwner && p.claimedByUid && !isMe && !hasLeftGroup(p) ? (
        <Button title={tr("Remove from group")} tone="dangerQuiet" size="sm" onPress={() => onRemove(p.claimedByUid!, shown)} testID={`person-${p.participantId}-remove`} />
      ) : null}
      {isOwner && !readOnly && p.isActive && !p.claimedByUid && !hasLeftGroup(p) ? (
        confirmRemove ? (
          <Notice tone="bad">
            <Body small>{tr("{0} stays in past costs but is left out of new ones.", [shown])}</Body>
            <Button
              title={tr("Remove {0}", [shown])}
              tone="danger"
              busy={busy}
              onPress={async () => {
                opId.current = app.deps.uuid();
                if (await run(() => app.repo.updateParticipant(app.uid!, groupId, { participantId: p.participantId, isActive: false }, opId.current))) setConfirmRemove(false);
              }}
              testID={`person-${p.participantId}-remove-yes`}
            />
            <Button title={tr("Cancel")} tone="secondary" onPress={() => setConfirmRemove(false)} />
          </Notice>
        ) : (
          <Button title={tr("Remove person")} tone="dangerQuiet" size="sm" onPress={() => setConfirmRemove(true)} testID={`person-${p.participantId}-remove-person`} />
        )
      ) : null}
      {readOnly ? null : renaming !== null ? (
        <View style={{ gap: space.sm }}>
          <Field
            label={tr("New name for {0}", [shown])}
            value={renaming}
            onChangeText={(v) => {
              setRenaming(v);
              setError(null);
            }}
            maxLength={LIMITS.participantName + 10}
            error={error}
            testID={`person-${p.participantId}-name`}
          />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            <Button title={tr("Save name")} onPress={saveName} busy={busy} style={{ flexGrow: 1 }} testID={`person-${p.participantId}-save`} />
            <Button title={tr("Cancel")} tone="secondary" onPress={() => setRenaming(null)} style={{ flexGrow: 1 }} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          <Button
            title={tr("Rename")}
            tone="secondary"
            onPress={() => {
              opId.current = app.deps.uuid();
              setRenaming(p.displayName);
            }}
            testID={`person-${p.participantId}-rename`}
          />
          {late && p.joiningPolicy === 'PROSPECTIVE' ? (
            <Button title={tr("Share earlier costs too")} tone="secondary" onPress={() => onShareEarlier(p)} testID={`person-${p.participantId}-earlier`} />
          ) : null}
        </View>
      )}
      {error && renaming === null ? <Notice tone="bad">{tr(error)}</Notice> : null}
    </View>
  );
}
