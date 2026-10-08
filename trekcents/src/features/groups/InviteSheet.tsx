// Invite (spec 3.4). The link holds a one-time secret; the server keeps
// only its hash, so a new link is made only on an explicit tap.
import React, { useState } from 'react';
import { Share } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Notice } from '../../components/ui';
import { cloudErrorMessage } from '../../data/session';
import { inviteLink } from '../../domain/joinInput';
import { useAppData } from '../app/AppData';

export function InviteSheet({ visible, groupId, groupName, onClose }: { visible: boolean; groupId: string; groupName: string; onClose: () => void }) {
  const app = useAppData();
  const [invite, setInvite] = useState<{ link: string; expiresAt: number } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    setFailure(null);
    const r = await app.actions.createInvite(groupId);
    setBusy(false);
    if (r.ok) setInvite({ link: inviteLink(r.value.token), expiresAt: r.value.expiresAt });
    else setFailure(cloudErrorMessage(r.code));
  }

  const message = invite ? `Join “${groupName}” on TrekCents to split our expenses: ${invite.link}` : '';
  return (
    <Sheet visible={visible} title="Invite people" onClose={onClose} testID="invite-sheet">
      <Body muted>
        Anyone with the link can join as an editor and add expenses until it expires. Share it only with people in this group.
      </Body>
      {invite ? (
        <>
          <Notice tone="good">
            <Body small selectable testID="invite-link">{invite.link}</Body>
            <Body small muted>{`Works until ${new Date(invite.expiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}.`}</Body>
          </Notice>
          <Button title="Share link" onPress={() => Share.share({ message })} testID="invite-share" />
          <Button title="Make a new link" tone="secondary" onPress={create} busy={busy} />
        </>
      ) : (
        <Button title="Create invite link" onPress={create} busy={busy} testID="invite-create" />
      )}
      {failure ? <Notice tone="bad">{failure}</Notice> : null}
    </Sheet>
  );
}
