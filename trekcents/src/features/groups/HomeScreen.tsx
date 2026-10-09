import { tr } from '../../i18n/index';
import { ensureSampleTrip, isSample, SAMPLE_GROUP, SAMPLE_UID } from '../../data/sample';
// Home (spec 2.2, 2.3): the first of the two top-level screens. Everything
// else here opens as a sheet.
import { router } from 'expo-router';
import React, { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Heading, IconButton, Notice } from '../../components/ui';
import type { HomeGroupCard } from '../../data/groups';
import { todayIn } from '../../domain/dates';
import { GUTTER, radius, space, useTheme } from '../../theme';
import { useAppData, useLive } from '../app/AppData';
import { plural } from '../format';
import { CreateGroupSheet } from './CreateGroupSheet';
import { GroupCard } from './GroupCard';
import { JoinSheet } from './JoinSheet';
import { SettingsSheet } from '../settings/SettingsSheet';
import { RemoveFromPhone } from './RemoveFromPhone';

type Open = { kind: 'none' } | { kind: 'create' } | { kind: 'join'; text?: string } | { kind: 'options'; card: HomeGroupCard } | { kind: 'remove'; card: HomeGroupCard } | { kind: 'settings' };

export function HomeScreen({ joinToken }: { joinToken?: string }) {
  const app = useAppData();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState<Open>(joinToken ? { kind: 'join', text: joinToken } : { kind: 'none' });
  const cards = useLive(async (a) => {
    const [local, account] = await Promise.all([
      a.groups.homeCards(SAMPLE_UID),
      a.uid && a.uid !== SAMPLE_UID ? a.groups.homeCards(a.uid) : Promise.resolve([]),
    ]);
    return [...local, ...account.filter((card) => !local.some((sample) => sample.groupId === card.groupId))];
  }, []);
  const pending = useLive((a) => (a.uid ? a.repo.pendingOperationCount(a.uid) : Promise.resolve(0)), []);
  const [sampleBusy, setSampleBusy] = useState(false);
  const [sampleError, setSampleError] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const today = todayIn(Intl.DateTimeFormat().resolvedOptions().timeZone);

  // A new invite link while Home is open: the route remounts this screen
  // (key = token in src/app/index.tsx), so `open` starts from it again.

  const all = cards.value ?? [];
  const list = all.filter((c) => !c.archived);
  const archivedList = all.filter((c) => c.archived);
  const close = () => setOpen({ kind: 'none' });
  const openGroup = (groupId: string) => {
    close();
    router.push({ pathname: '/group/[id]', params: { id: groupId } });
  };
  // A revoked group can't be opened, archived or not; its options sheet explains why.
  const openCard = (card: HomeGroupCard) => (card.revoked ? setOpen({ kind: 'options', card }) : openGroup(card.groupId));

  const setArchived =async (card: HomeGroupCard, archived: boolean) => {
    const uid = isSample(card.groupId) ? SAMPLE_UID : app.uid;
    if (!uid) return;
    await app.groups.setArchived(uid, card.groupId, archived);
    app.changed();
    close();
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView
        contentContainerStyle={{ padding: GUTTER, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 32, gap: 16 }}
        testID="home"
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <View style={{ flex: 1 }}>
            <Heading level={1}>TrekCents</Heading>
          </View>
          <IconButton icon="settings" accessibilityLabel={tr("Settings")} onPress={() => setOpen({ kind: 'settings' })} testID="settings" />
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <Button title={tr("New group")} icon="plus" size="sm" onPress={() => setOpen({ kind: 'create' })} style={{ flexGrow: 1, flexBasis: 140 }} testID="new-group" />
          <Button title={tr("Join with code")} tone="secondary" size="sm" onPress={() => setOpen({ kind: 'join' })} style={{ flexGrow: 1, flexBasis: 140 }} testID="join-group" />
        </View>

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', paddingTop: space.sm }}>
          <Heading level={2}>{tr("Your groups")}</Heading>
          {list.length ? <Body muted small>{plural(list.length, 'group')}</Body> : null}
        </View>

        {cards.error ? <Notice tone="bad">{tr("Couldn't read your groups: {0}", [cards.error.message])}</Notice> : null}
        {cards.value && !all.length ? (
          <View style={{ gap: 6, padding: space.lg, borderRadius: radius.lg, borderWidth: 1, borderStyle: 'dashed', borderColor: t.line }}>
            <Body>{tr("No groups on this phone yet.")}</Body>
            <Body muted small>{tr("Split group expenses without the guesswork.")}</Body>
            <Body muted small>{tr("Start one for your next trip, or join with the invite link a friend sent you.")}</Body>
          </View>
        ) : null}
        {list.map((card) => (
          <GroupCard
            key={card.groupId}
            card={card}
            today={today}
            onOpen={() => openCard(card)}
            onOptions={() => setOpen({ kind: 'options', card })}
          />
        ))}

        {archivedList.length ? (
          <>
            <Button
              title={showArchived ? tr("Hide archived ({0})", [String(archivedList.length)]) : tr("Show archived ({0})", [String(archivedList.length)])}
              tone="quiet"
              onPress={() => setShowArchived((v) => !v)}
              testID="toggle-archived"
            />
            {showArchived
              ? archivedList.map((card) => (
                  <GroupCard key={card.groupId} card={card} today={today} onOpen={() => openCard(card)} onOptions={() => setOpen({ kind: 'options', card })} />
                ))
              : null}
          </>
        ) : null}

        {!app.cloudConfigured ? <Notice tone="info">{tr("Groups are saved on this phone only. Sharing and joining groups needs a cloud account, which this build doesn’t have yet.")}</Notice> : null}

        {/* Only offered to a fresh phone; once any group exists it is reached from its card. */}
        {cards.value && !all.length ? (
          <Button title={tr("Try a sample trip locally")} tone="quiet" testID="sample-trip" busy={sampleBusy} onPress={async () => {
            if (sampleBusy) return;
            setSampleBusy(true); setSampleError(false);
            try { await ensureSampleTrip(app.repo, app.groups); app.changed(); openGroup(SAMPLE_GROUP); }
            catch { setSampleError(true); }
            finally { setSampleBusy(false); }
          }} />
        ) : null}
        {sampleError ? <Notice tone="bad">{tr('Could not open the sample trip. Try again.')}</Notice> : null}
      </ScrollView>

      <CreateGroupSheet visible={open.kind === 'create'} onClose={close} onCreated={openGroup} />
      <JoinSheet key={open.kind === 'join' ? `join:${open.text ?? ''}` : 'join'} visible={open.kind === 'join'} initialText={open.kind === 'join' ? open.text : undefined} onClose={close} onJoined={openGroup} />

      {open.kind === 'options' ? (
        <Sheet visible title={open.card.name} onClose={close} testID="group-options">
          {open.card.revoked ? (
            <Notice tone="bad">{tr("Your access to this group was removed, so it can’t be opened or changed from this phone. Remove the copy kept here when you’re ready.")}</Notice>
          ) : (
            <Button title={tr("Open group")} onPress={() => openGroup(open.card.groupId)} testID="options-open" />
          )}
          <Button
            title={open.card.archived ? tr("Unarchive group") : tr("Archive group")}
            tone="secondary"
            onPress={() => setArchived(open.card, !open.card.archived)}
            testID="options-archive"
          />
          <Button title={tr("Remove from this phone")} tone="secondary" onPress={() => setOpen({ kind: 'remove', card: open.card })} testID="options-remove" />
          <Body muted small>{tr("Archiving hides the group from your main list on this phone. Nothing is deleted.")}</Body>
          <Body muted small>{tr("Removing only affects this phone. It doesn’t delete the group or leave it for anyone else.")}</Body>
        </Sheet>
      ) : null}

      <RemoveFromPhone group={open.kind === 'remove' ? open.card : null} onRemoved={close} onCancel={close} />

      {open.kind === 'settings' ? <SettingsSheet onClose={close} /> : null}
    </View>
  );
}
