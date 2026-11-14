import { tr, useLanguage } from '../../i18n/index';
// "Which one is you?" after joining a shared group: links this account to a person so history and the
// expense list can name who added or changed what. Shown until answered, or "Not in this list" on this phone.
import React, { useState } from 'react';
import { View } from 'react-native';
import { Body, Button, Notice } from '../../components/ui';
import { cloudErrorMessage } from '../../data/session';
import type { ParticipantDoc } from '../../domain/schema';
import { useAppData } from '../app/AppData';
import type { Claims } from './useClaims';
import { space } from '../../theme';

// A member's pick is a claim the owner approves (identity isolation item 2); until then this card says so. An owner's
// proposal (item 3) is asked here too, and links only if this member accepts it.
function Frame({ bare, children }: { bare: boolean; children: React.ReactNode }) {
  return bare ? <>{children}</> : <Notice tone="info">{children}</Notice>;
}

// `bare` drops the notice frame, for when it sits inside the group's "Needs your attention" card. An owner's own pick
// links straight away, so only members are told the owner confirms it.
export function WhoAreYou({ groupId, people, canAddPerson, claims, isOwner = false, bare = false }: {
  groupId: string; people: readonly ParticipantDoc[]; canAddPerson: boolean; claims: Claims; isOwner?: boolean; bare?: boolean;
}) {
  useLanguage();
  const app = useAppData();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const open = people.filter((p) => p.isActive && !p.leftDate && !p.claimedByUid);

  const waitingFor = claims.myPending ? people.find((p) => p.participantId === claims.myPending) : undefined;
  const proposed = claims.myProposal ? people.find((p) => p.participantId === claims.myProposal) : undefined;
  const myLinked = people.find((p) => !!app.uid && p.claimedByUid === app.uid)?.participantId ?? null;

  async function pick(participantId: string | null, key = participantId ?? 'cancel') {
    setBusy(key);
    setProblem(null);
    const r = await app.actions.linkSelf(groupId, participantId);
    setBusy(null);
    if (!r.ok) return setProblem(cloudErrorMessage(r.code, r.reason));
    claims.adopt(r.value);
    app.changed();
  }

  if (proposed) {
    return (
      <Frame bare={bare}>
        <View style={{ gap: space.sm }} testID="who-proposed">
          <Body small>{tr('The owner says you are {0}. Is that right?', [proposed.displayName])}</Body>
          <Body small muted>{tr('Only say yes if it’s you. Your account will be {0} in this group.', [proposed.displayName])}</Body>
          {problem ? <Body small>{problem}</Body> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            <Button title={tr('Yes, that’s me')} size="sm" busy={busy === proposed.participantId} onPress={() => pick(proposed.participantId)} style={{ flexGrow: 1 }} testID="who-accept" />
            {/* Re-sending the current link (or none) declines and keeps that link. */}
            <Button title={tr('Not me')} tone="secondary" size="sm" busy={busy === 'cancel'} onPress={() => pick(myLinked, 'cancel')} style={{ flexGrow: 1 }} testID="who-decline" />
          </View>
        </View>
      </Frame>
    );
  }

  if (waitingFor) {
    return (
      <Frame bare={bare}>
        <View style={{ gap: space.sm }} testID="who-waiting">
          <Body small>{tr('Waiting for the owner to confirm you’re {0}.', [waitingFor.displayName])}</Body>
          <Body small muted>{tr('Your own balance shows here once they confirm.')}</Body>
          {problem ? <Body small>{problem}</Body> : null}
          <Button title={tr('Cancel request')} tone="quiet" size="sm" busy={busy === 'cancel'} onPress={() => pick(null)} testID="who-cancel" />
        </View>
      </Frame>
    );
  }

  async function notListed() {
    await app.groups.dismissWhoAsk(app.uid!, groupId);
    app.changed();
  }

  return (
    <Frame bare={bare}>
      <View style={{ gap: space.sm }} testID="who-are-you">
        <Body style={{ fontWeight: '700' }}>{tr('Which one is you?')}</Body>
        <Body small>{tr('Pick your name so everyone can see who added or changed each expense.')}</Body>
        {!isOwner ? <Body small muted>{tr('The owner confirms it’s you, then your own balance shows here.')}</Body> : null}
        {problem ? <Body small>{problem}</Body> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {open.map((p) => (
            <Button key={p.participantId} title={p.displayName} tone="secondary" size="sm" busy={busy === p.participantId}
              accessibilityLabel={tr('I’m {0}', [p.displayName])}
              onPress={() => pick(p.participantId)} testID={`who-${p.participantId}`} />
          ))}
        </View>
        <Button title={tr('Not in this list')} tone="quiet" size="sm" onPress={notListed} testID="who-not-listed" />
        {canAddPerson ? <Body small muted>{tr('You can add yourself with Add person, then choose “This is me” in People.')}</Body> : null}
      </View>
    </Frame>
  );
}
