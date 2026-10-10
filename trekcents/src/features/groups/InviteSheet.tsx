import { errorMessage, tr, useLanguage, locale } from '../../i18n/index';
// Invite (spec 3.4). The link holds a one-time secret; the server keeps
// only its hash, so a new link is made only on an explicit tap.
import React, { useState } from 'react';
import { Share } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Notice } from '../../components/ui';
import { apiBaseUrl } from '../../data/cloud';
import { cloudErrorMessage } from '../../data/session';
import { inviteLink } from '../../domain/joinInput';
import { useAppData } from '../app/AppData';

export function InviteSheet({ visible, groupId, groupName, onClose }: { visible: boolean; groupId: string; groupName: string; onClose: () => void }) {
  useLanguage();
  const app = useAppData();
  const [invite, setInvite] = useState<{ link: string; expiresAt: number } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    setFailure(null);
    const r = await app.actions.createInvite(groupId);
    setBusy(false);
    if (r.ok) setInvite({ link: inviteLink(r.value.token, apiBaseUrl()), expiresAt: r.value.expiresAt });
    else setFailure(cloudErrorMessage(r.code));
  }

  const message = invite ? tr("Join “{0}” on MoniSplit to split our expenses: {1}", [groupName, invite.link]) : '';
  return (
    <Sheet visible={visible} title={tr("Invite people")} onClose={onClose} testID="invite-sheet">
      <Body muted>{tr("Anyone with the link can join as an editor and add expenses until it expires. Share it only with people in this group.")}</Body>
      {invite ? (
        <>
          <Notice tone="good">
            <Body small selectable testID="invite-link">{invite.link}</Body>
            <Body small muted>{tr("Works until {0}.", [new Date(invite.expiresAt).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' })])}</Body>
          </Notice>
          <Button title={tr("Share link")} onPress={() => Share.share({ message })} testID="invite-share" />
          <Button title={tr("Make a new link")} tone="secondary" onPress={create} busy={busy} />
        </>
      ) : (
        <Button title={tr("Create invite link")} onPress={create} busy={busy} testID="invite-create" />
      )}
      {failure ? <Notice tone="bad">{errorMessage(failure)}</Notice> : null}
    </Sheet>
  );
}
