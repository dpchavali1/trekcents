import { errorMessage, tr, useLanguage, locale } from '../../i18n/index';
// Invite (spec 3.4). The link holds a one-time secret; the server keeps
// only its hash, so a new link is made only on an explicit tap. "Make a new link" turns the previous one off, and the
// group's live links are listed with Revoke (owners see all, editors their own), so a link shared in the wrong chat can
// be stopped from the phone.
import React, { useCallback, useEffect, useState } from 'react';
import { Share, View } from 'react-native';
import { useTheme, space } from '../../theme';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Notice, SectionLabel } from '../../components/ui';
import { apiBaseUrl } from '../../data/cloud';
import type { InviteInfo } from '../../data/groupActions';
import { cloudErrorMessage } from '../../data/session';
import { inviteLink } from '../../domain/joinInput';
import { useAppData } from '../app/AppData';
import { sharePersonInvite } from './personInvite';

const day = (ms: number) => new Date(ms).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });

// `people`: the people in the list who have no account yet (the owner's view only), each with a one-tap Share of their own link.
export function InviteSheet({ visible, groupId, groupName, people = [], onClose }: { visible: boolean; groupId: string; groupName: string; people?: readonly { participantId: string; displayName: string }[]; onClose: () => void }) {
  useLanguage();
  const t = useTheme();
  const app = useAppData();
  const [invite, setInvite] = useState<{ inviteId: string; link: string; expiresAt: number } | null>(null);
  const [links, setLinks] = useState<InviteInfo[]>([]);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A person's link made from this sheet, so sharing again turns the earlier one off.
  const [personLinks, setPersonLinks] = useState<Record<string, string>>({});
  const [sharing, setSharing] = useState<string | null>(null);
  // Set when "Make a new link" made the new one but could not turn the old one off (e.g. offline between the calls).
  const [oldStillOn, setOldStillOn] = useState<string | null>(null);

  const fetchLinks = useCallback(() => app.actions.listInvites(groupId), [app, groupId]);
  // A failed list says so (with a retry) instead of looking like there are no links.
  const [listFailure, setListFailure] = useState<string | null>(null);
  const load = async () => {
    const r = await fetchLinks();
    if (r.ok) { setLinks(r.value); setListFailure(null); } else setListFailure(cloudErrorMessage(r.code, r.reason));
  };
  useEffect(() => {
    if (!visible) return;
    let live = true;
    void fetchLinks().then((r) => {
      if (!live) return;
      if (r.ok) { setLinks(r.value); setListFailure(null); } else setListFailure(cloudErrorMessage(r.code, r.reason));
    });
    return () => { live = false; };
  }, [visible, fetchLinks]);

  async function create() {
    setBusy(true);
    setFailure(null);
    setOldStillOn(null);
    const r = await app.actions.createInvite(groupId);
    if (r.ok) {
      // Only one shown link at a time: the one it replaces stops working, like a person's link in PeopleSheet.
      const old = invite ? await app.actions.revokeInvite(groupId, invite.inviteId) : null;
      setInvite({ inviteId: r.value.inviteId, link: inviteLink(r.value.token, apiBaseUrl()), expiresAt: r.value.expiresAt });
      // The new link is real either way; if the old one is still on, say so. It stays in the list below with Revoke to retry.
      if (old && !old.ok) setOldStillOn(old.code);
      await load();
    } else setFailure(cloudErrorMessage(r.code, r.reason));
    setBusy(false);
  }

  async function sharePerson(p: { participantId: string; displayName: string }) {
    setSharing(p.participantId);
    setFailure(null);
    const r = await sharePersonInvite(app.actions, groupId, groupName, p, personLinks[p.participantId] ?? null);
    setSharing(null);
    if (r.ok) setPersonLinks((m) => ({ ...m, [p.participantId]: r.inviteId }));
    else setFailure(cloudErrorMessage(r.code, r.reason));
  }

  async function revoke(inviteId: string) {
    setBusy(true);
    setFailure(null);
    const r = await app.actions.revokeInvite(groupId, inviteId);
    setConfirming(null);
    if (r.ok) {
      if (invite?.inviteId === inviteId) setInvite(null);
      setOldStillOn(null);
      await load();
    } else setFailure(cloudErrorMessage(r.code, r.reason));
    setBusy(false);
  }

  const now = app.deps.now();
  // Group links only: a link for one person is managed from that person in People.
  const live = links.filter((l) => !l.participantId && !l.revokedAt && l.expiresAt > now && l.uses < l.maxUses);
  const message = invite ? tr("Join “{0}” on MoniSplit to split our expenses: {1}", [groupName, invite.link]) : '';
  return (
    <Sheet visible={visible} title={tr("Invite people")} onClose={onClose} testID="invite-sheet">
      {people.length ? (
        <View style={{ gap: space.sm }} testID="invite-people">
          <SectionLabel>{tr("People already in the list")}</SectionLabel>
          <Body muted small>{tr("Their own link joins them as that person, so you don't have to confirm who they are.")}</Body>
          {people.map((p) => (
            <View key={p.participantId} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.xs, borderBottomWidth: 1, borderBottomColor: t.line }}>
              <Body style={{ flex: 1, fontWeight: '600' }}>{p.displayName}</Body>
              <Button
                title={tr("Share")} icon="share" tone="secondary" size="sm" busy={sharing === p.participantId}
                accessibilityLabel={tr("Share a link with {0}", [p.displayName])}
                onPress={() => void sharePerson(p)} testID={`invite-person-${p.participantId}`}
              />
            </View>
          ))}
          <SectionLabel>{tr("Link for anyone")}</SectionLabel>
        </View>
      ) : null}
      <Body muted>{tr("Anyone with the link can join as an editor and add expenses until it expires or you turn it off. Share it only with people in this group.")}</Body>
      {people.length ? <Body muted small>{tr("They pick who they are; you confirm.")}</Body> : null}
      {invite ? (
        <>
          <Notice tone="good">
            <Body small selectable testID="invite-link">{invite.link}</Body>
            <Body small muted>{tr("Works until {0}.", [day(invite.expiresAt)])}</Body>
          </Notice>
          <Button title={tr("Share link")} onPress={() => Share.share({ message })} testID="invite-share" />
          <Button title={tr("Make a new link")} tone="secondary" onPress={create} busy={busy} testID="invite-new" />
        </>
      ) : (
        <Button title={tr("Create invite link")} onPress={create} busy={busy} testID="invite-create" />
      )}
      {live.length ? <Body muted>{tr("Active invite links ({0})", [live.length])}</Body> : null}
      {live.map((l) => (
        <Notice key={l.inviteId} tone="info">
          <Body small>{tr("Link made {0}, works until {1}.", [day(l.createdAt), day(l.expiresAt)])}</Body>
          {confirming === l.inviteId ? (
            <>
              <Body small>{tr("Turn off this invite link? Nobody else can join with it.")}</Body>
              <Button title={tr("Yes, revoke")} tone="danger" size="sm" onPress={() => revoke(l.inviteId)} busy={busy} testID={`invite-revoke-confirm-${l.inviteId}`} />
              <Button title={tr("Keep it")} tone="quiet" size="sm" onPress={() => setConfirming(null)} />
            </>
          ) : (
            <Button title={tr("Revoke")} tone="dangerQuiet" size="sm" onPress={() => setConfirming(l.inviteId)} testID={`invite-revoke-${l.inviteId}`} />
          )}
        </Notice>
      ))}
      {oldStillOn ? (
        <View testID="invite-old-still-on">
          <Notice tone="bad">
            {tr("The new link is ready, but the old one is still on: {0} Turn it off in the list below.", [errorMessage(oldStillOn)])}
          </Notice>
        </View>
      ) : null}
      {failure ? <Notice tone="bad">{errorMessage(failure)}</Notice> : null}
      {listFailure ? (
        <Notice tone="bad">
          <Body small>{tr("Couldn't load your invite links. {0}", [errorMessage(listFailure)])}</Body>
          <Button title={tr("Try again")} tone="secondary" size="sm" onPress={() => void load()} testID="invite-list-retry" />
        </Notice>
      ) : null}
    </Sheet>
  );
}
