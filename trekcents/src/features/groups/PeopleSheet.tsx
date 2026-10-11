import { rememberMessage, errorMessage, tr, useLanguage } from '../../i18n/index';
// "View people" (spec 2.4, 3.3): who shares from when, rename (audited on
// the server), "Share earlier costs too" for late joiners, and each
// person's own upload state with Try again / Discard after a refusal.
import React, { useRef, useState } from 'react';
import { View } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { StatusBadge } from '../../components/StatusBadge';
import { Body, Button, Field, Notice } from '../../components/ui';
import type { ParticipantView } from '../../data/repo';
import { cloudErrorMessage } from '../../data/session';
import { hasLeftGroup } from './membershipModel';
import { effectiveFrom } from '../../domain/allocate';
import { compareDates, type LocalDate } from '../../domain/dates';
import { LIMITS } from '../../domain/groupCommands';
import type { ParticipantDoc } from '../../domain/schema';
import { useTheme } from '../../theme';
import { useAppData } from '../app/AppData';
import { dayLabel } from '../format';

export function PeopleSheet({
  visible,
  groupId,
  people,
  accountingStartDate,
  today,
  readOnly,
  canLink,
  isOwner,
  onRemove,
  onShareEarlier,
  onAddPerson,
  onClose,
}: {
  visible: boolean;
  groupId: string;
  people: readonly ParticipantView[];
  accountingStartDate: LocalDate;
  today: string;
  readOnly: boolean;
  // A shared group this account is still in: people can say which one they are.
  canLink: boolean;
  isOwner: boolean;
  onRemove: (uid: string, name: string) => void;
  onShareEarlier: (p: ParticipantDoc) => void;
  onAddPerson: () => void;
  onClose: () => void;
}) {
  useLanguage();
  return (
    <Sheet
      visible={visible}
      title={tr("People")}
      onClose={onClose}
      testID="people-sheet"
      footer={readOnly ? null : <Button title={tr("Add person")} icon="userPlus" tone="secondary" onPress={onAddPerson} testID="people-add" />}
    >
      {people.map((v) => (
        <PersonRow
          key={v.participant.participantId}
          view={v}
          groupId={groupId}
          accountingStartDate={accountingStartDate}
          today={today}
          readOnly={readOnly}
          canLink={canLink}
          isOwner={isOwner}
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
  accountingStartDate,
  today,
  readOnly,
  canLink,
  isOwner,
  onRemove,
  onShareEarlier,
}: {
  view: ParticipantView;
  groupId: string;
  accountingStartDate: LocalDate;
  today: string;
  readOnly: boolean;
  canLink: boolean;
  isOwner: boolean;
  onRemove: (uid: string, name: string) => void;
  onShareEarlier: (p: ParticipantDoc) => void;
}) {
  const app = useAppData();
  const t = useTheme();
  const p = view.participant;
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
  async function link(participantId: string | null) {
    setBusy(true);
    setError(null);
    const r = await app.actions.linkSelf(groupId, participantId);
    setBusy(false);
    if (!r.ok) return setError(cloudErrorMessage(r.code));
    app.changed();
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
    <View style={{ gap: 6, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: t.line }} testID={`person-${p.participantId}`}>
      <Body style={{ fontWeight: '700' }}>{p.displayName + (isMe ? tr(' (you)') : '') + (!p.isActive ? tr(" (no longer sharing)") : hasLeftGroup(p) ? tr(" (left)") : '')}</Body>
      <Body small muted>{late ? tr("Shares from {0}", [dayLabel(from, today)]) : tr("Shares from the start of the group")}</Body>
      {view.status !== 'SYNCED' ? <StatusBadge status={view.status} /> : null}

      {view.status === 'NEEDS_ATTENTION' && view.attentionOperationId ? (
        <Notice tone="bad">
          <Body small>{view.reason ? errorMessage(view.reason) : tr("The server did not accept this change.")}</Body>
          {confirmDiscard ? (
            <View style={{ gap: 8 }}>
              <Body small>{tr("Your change to this person is discarded and everyone else’s version is kept. This can’t be undone.")}</Body>
              <Button title={tr("Discard my change")} tone="danger" busy={busy} onPress={() => run(() => app.repo.useLatest(app.uid!, view.attentionOperationId!))} testID={`person-${p.participantId}-discard-yes`} />
              <Button title={tr("Keep my change")} tone="secondary" onPress={() => setConfirmDiscard(false)} />
            </View>
          ) : (
            <View style={{ gap: 8 }}>
              <Button title={tr("Try again")} tone="secondary" busy={busy} onPress={() => run(() => app.repo.retryOperation(app.uid!, view.attentionOperationId!, { rebase: true }))} testID={`person-${p.participantId}-retry`} />
              <Button title={tr("Discard my change")} tone="secondary" onPress={() => setConfirmDiscard(true)} testID={`person-${p.participantId}-discard`} />
            </View>
          )}
        </Notice>
      ) : null}

      {canLink && view.status === 'SYNCED' && (isMe || !p.claimedByUid) ? (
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
        <Button title={tr("Remove from group")} tone="quiet" size="sm" onPress={() => onRemove(p.claimedByUid!, p.displayName)} testID={`person-${p.participantId}-remove`} />
      ) : null}
      {isOwner && !readOnly && p.isActive && !p.claimedByUid && !hasLeftGroup(p) ? (
        confirmRemove ? (
          <Notice tone="bad">
            <Body small>{tr("{0} stays in past costs but is left out of new ones.", [p.displayName])}</Body>
            <Button
              title={tr("Remove {0}", [p.displayName])}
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
          <Button title={tr("Remove person")} tone="quiet" size="sm" onPress={() => setConfirmRemove(true)} testID={`person-${p.participantId}-remove-person`} />
        )
      ) : null}
      {readOnly ? null : renaming !== null ? (
        <View style={{ gap: 8 }}>
          <Field
            label={tr("New name for {0}", [p.displayName])}
            value={renaming}
            onChangeText={(v) => {
              setRenaming(v);
              setError(null);
            }}
            maxLength={LIMITS.participantName + 10}
            error={error}
            testID={`person-${p.participantId}-name`}
          />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Button title={tr("Save name")} onPress={saveName} busy={busy} style={{ flexGrow: 1 }} testID={`person-${p.participantId}-save`} />
            <Button title={tr("Cancel")} tone="secondary" onPress={() => setRenaming(null)} style={{ flexGrow: 1 }} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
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
