import { tr, useLanguage } from '../../i18n/index';
// "Which one is you?" after joining a shared group: links this account to a person so history and the
// expense list can name who added or changed what. Shown until answered, or "Not in this list" on this phone.
import React, { useState } from 'react';
import { View } from 'react-native';
import { Body, Button, Notice } from '../../components/ui';
import { cloudErrorMessage } from '../../data/session';
import type { ParticipantDoc } from '../../domain/schema';
import { useAppData } from '../app/AppData';

export function WhoAreYou({ groupId, people, canAddPerson }: { groupId: string; people: readonly ParticipantDoc[]; canAddPerson: boolean }) {
  useLanguage();
  const app = useAppData();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const open = people.filter((p) => p.isActive && !p.leftDate && !p.claimedByUid);

  async function pick(participantId: string) {
    setBusy(participantId);
    setProblem(null);
    const r = await app.actions.linkSelf(groupId, participantId);
    setBusy(null);
    if (!r.ok) return setProblem(cloudErrorMessage(r.code));
    app.changed();
  }

  async function notListed() {
    await app.groups.dismissWhoAsk(app.uid!, groupId);
    app.changed();
  }

  return (
    <Notice tone="info">
      <View style={{ gap: 8 }} testID="who-are-you">
        <Body style={{ fontWeight: '700' }}>{tr('Which one is you?')}</Body>
        <Body small>{tr('Pick your name so everyone can see who added or changed each expense.')}</Body>
        {problem ? <Body small>{problem}</Body> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {open.map((p) => (
            <Button key={p.participantId} title={p.displayName} tone="secondary" size="sm" busy={busy === p.participantId}
              accessibilityLabel={tr('I’m {0}', [p.displayName])}
              onPress={() => pick(p.participantId)} testID={`who-${p.participantId}`} />
          ))}
        </View>
        <Button title={tr('Not in this list')} tone="quiet" size="sm" onPress={notListed} testID="who-not-listed" />
        {canAddPerson ? <Body small muted>{tr('You can add yourself with Add person, then choose “This is me” in People.')}</Body> : null}
      </View>
    </Notice>
  );
}
