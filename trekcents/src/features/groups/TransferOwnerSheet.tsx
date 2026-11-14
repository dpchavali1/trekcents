import { tr, useLanguage } from '../../i18n/index';
// Owner picks another member to own the group. Members are the people who linked themselves ("This is me").
import React, { useState } from 'react';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Chip, ChipRow, Notice } from '../../components/ui';
import { cloudErrorMessage } from '../../data/session';
import type { ParticipantDoc } from '../../domain/schema';
import { useAppData } from '../app/AppData';
import { hasLeftGroup } from './membershipModel';

export function TransferOwnerSheet({ groupId, people, onClose, onDone }: {
  groupId: string; people: readonly ParticipantDoc[]; onClose: () => void; onDone: (message: string) => void;
}) {
  useLanguage();
  const app = useAppData();
  const options = people.filter((p) => p.claimedByUid && p.claimedByUid !== app.uid && !hasLeftGroup(p));
  const [pick, setPick] = useState<ParticipantDoc | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function confirm() {
    if (!pick?.claimedByUid) return;
    setBusy(true); setProblem(null);
    const r = await app.actions.transferOwnership(groupId, pick.claimedByUid);
    setBusy(false);
    if (!r.ok) return setProblem(cloudErrorMessage(r.code, r.reason));
    app.changed();
    onDone(tr("Sent to {0}. They become owner once they accept under Requests.", [pick.displayName]));
  }

  return (
    <Sheet visible title={tr("Make someone else owner")} onClose={onClose} testID="transfer-owner-sheet">
      {options.length === 0 ? <Notice tone="info">{tr("Nobody else has joined with the app yet. Invite someone first.")}</Notice> : (
        <>
          <Body muted>{tr("The new owner can invite and remove people and change group settings. You stay in the group.")}</Body>
          <ChipRow>
            {options.map((p) => <Chip key={p.participantId} label={p.displayName} selected={pick?.participantId === p.participantId} onPress={() => setPick(p)} testID={`owner-${p.participantId}`} />)}
          </ChipRow>
          <Button title={pick ? tr("Hand over to {0}", [pick.displayName]) : tr("Choose a person")} tone="danger" disabled={!pick} busy={busy} onPress={() => void confirm()} testID="transfer-owner-confirm" />
        </>
      )}
      {problem ? <Notice tone="bad">{problem}</Notice> : null}
    </Sheet>
  );
}
