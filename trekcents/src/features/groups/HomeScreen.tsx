// Home (spec 2.2, 2.3): the first of the two top-level screens. Everything
// else here opens as a sheet.
import { router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Heading, Notice } from '../../components/ui';
import type { HomeGroupCard } from '../../data/groups';
import { todayIn } from '../../domain/dates';
import { loadGroups } from '../../store';
import { GUTTER, TOUCH, useTheme } from '../../theme';
import { useAppData, useLive } from '../app/AppData';
import { plural } from '../format';
import { CreateGroupSheet } from './CreateGroupSheet';
import { GroupCard } from './GroupCard';
import { JoinSheet } from './JoinSheet';
import { RemoveFromPhone } from './RemoveFromPhone';

type Open = { kind: 'none' } | { kind: 'create' } | { kind: 'join'; text?: string } | { kind: 'options'; card: HomeGroupCard } | { kind: 'remove'; card: HomeGroupCard } | { kind: 'settings' };

export function HomeScreen({ joinToken }: { joinToken?: string }) {
  const app = useAppData();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState<Open>(joinToken ? { kind: 'join', text: joinToken } : { kind: 'none' });
  const cards = useLive((a) => (a.uid ? a.groups.homeCards(a.uid) : Promise.resolve([])), []);
  const pending = useLive((a) => (a.uid ? a.repo.pendingOperationCount(a.uid) : Promise.resolve(0)), []);
  const [legacyCount, setLegacyCount] = useState(0);
  const today = todayIn(Intl.DateTimeFormat().resolvedOptions().timeZone);

  useEffect(() => {
    loadGroups().then((g: unknown[]) => setLegacyCount(g.length));
  }, []);
  // A new invite link while Home is open: the route remounts this screen
  // (key = token in src/app/index.tsx), so `open` starts from it again.

  const list = cards.value ?? [];
  const close = () => setOpen({ kind: 'none' });
  const openGroup = (groupId: string) => {
    close();
    router.push({ pathname: '/group/[id]', params: { id: groupId } });
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView
        contentContainerStyle={{ padding: GUTTER, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 32, gap: 16 }}
        testID="home"
      >
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
          <View style={{ flex: 1, gap: 4 }}>
            <Heading level={1}>TrekCents</Heading>
            <Body muted>Split group expenses without the guesswork.</Body>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Settings"
            onPress={() => setOpen({ kind: 'settings' })}
            testID="settings"
            style={{ minWidth: TOUCH, minHeight: TOUCH, alignItems: 'center', justifyContent: 'center' }}
          >
            <Text style={{ color: t.ink2, fontSize: 24 }}>⚙</Text>
          </Pressable>
        </View>

        {!app.cloudConfigured ? <Notice tone="warn">Cloud groups are not set up in this build, so you can’t create or join groups.</Notice> : null}

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <Button title="+ New group" onPress={() => setOpen({ kind: 'create' })} style={{ flexGrow: 1, flexBasis: 140 }} testID="new-group" />
          <Button title="Join with code" tone="secondary" onPress={() => setOpen({ kind: 'join' })} style={{ flexGrow: 1, flexBasis: 140 }} testID="join-group" />
        </View>

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap' }}>
          <Heading level={2}>Your groups</Heading>
          {list.length ? <Body muted small>{plural(list.length, 'group')}</Body> : null}
        </View>

        {cards.error ? <Notice tone="bad">{`Couldn't read your groups: ${cards.error.message}`}</Notice> : null}
        {cards.value && !list.length ? (
          <View style={{ gap: 6, padding: 16, borderRadius: 16, borderWidth: 1, borderStyle: 'dashed', borderColor: t.line }}>
            <Body>No groups on this phone yet.</Body>
            <Body muted small>Start one for your next trip, or join with the invite link a friend sent you.</Body>
          </View>
        ) : null}
        {list.map((card) => (
          <GroupCard
            key={card.groupId}
            card={card}
            today={today}
            onOpen={() => (card.revoked ? setOpen({ kind: 'options', card }) : openGroup(card.groupId))}
            onOptions={() => setOpen({ kind: 'options', card })}
          />
        ))}

        {legacyCount ? (
          <Button
            title={`Groups from the earlier version (${legacyCount})`}
            tone="secondary"
            onPress={() => router.push('/legacy')}
            testID="legacy-groups"
          />
        ) : null}
      </ScrollView>

      <CreateGroupSheet visible={open.kind === 'create'} onClose={close} onCreated={openGroup} />
      <JoinSheet visible={open.kind === 'join'} initialText={open.kind === 'join' ? open.text : undefined} onClose={close} onJoined={openGroup} />

      {open.kind === 'options' ? (
        <Sheet visible title={open.card.name} onClose={close} testID="group-options">
          {open.card.revoked ? (
            <Notice tone="bad">
              Your access to this group was removed, so it can’t be opened or changed from this phone. Remove the copy kept here when
              you’re ready.
            </Notice>
          ) : (
            <Button title="Open group" onPress={() => openGroup(open.card.groupId)} testID="options-open" />
          )}
          <Button title="Remove from this phone" tone="secondary" onPress={() => setOpen({ kind: 'remove', card: open.card })} testID="options-remove" />
          <Body muted small>
            Removing only affects this phone. It doesn’t delete the group or leave it for anyone else.
          </Body>
        </Sheet>
      ) : null}

      <RemoveFromPhone group={open.kind === 'remove' ? open.card : null} onRemoved={close} onCancel={close} />

      {open.kind === 'settings' ? (
        <Sheet visible title="Settings" onClose={close} testID="settings-sheet">
          <Heading level={3}>Account</Heading>
          <Body muted>
            {app.uid
              ? 'This phone is signed in without an account. Uninstalling the app loses access to your groups until account recovery arrives.'
              : "You're not signed in yet. Creating or joining a group signs this phone in."}
          </Body>
          {pending.value ? (
            <Notice tone="warn">{`${plural(pending.value, 'change')} on this phone ${pending.value === 1 ? "hasn't" : "haven't"} uploaded yet.`}</Notice>
          ) : null}
          <Heading level={3}>Language</Heading>
          <Body muted>English. Hindi and Telugu arrive in a later update.</Body>
        </Sheet>
      ) : null}
    </View>
  );
}
