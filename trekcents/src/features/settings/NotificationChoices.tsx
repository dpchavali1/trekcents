// Settings > Notifications: which push topics this account gets (src/domain/notificationPrefs.ts). Stored on the server,
// which sends the pushes, so the switches need an account and a connection. A tap shows at once and is put back, with
// a message, when the save fails.
import React, { useCallback, useEffect, useState } from 'react';
import { tr } from '../../i18n/index';
import { Body, Button, ErrorText, ListGroup, ListRow, Notice } from '../../components/ui';
import type { IconName } from '../../components/Icon';
import { NOTIFICATION_TOPICS, type NotificationPrefs, type NotificationTopic } from '../../domain/notificationPrefs';
import { useAppData } from '../app/AppData';

const ROWS: Record<NotificationTopic, { icon: IconName; label: () => string; description: () => string }> = {
  expenses: { icon: 'receipt', label: () => tr("Changes to your expenses"), description: () => tr("When someone else edits, deletes or restores an expense you added or paid") },
  joined: { icon: 'userPlus', label: () => tr("People joining"), description: () => tr("When someone joins one of your groups") },
  requests: { icon: 'flag', label: () => tr("Request results"), description: () => tr("When a change you were part of is approved, declined or expires, or a group's owner changes") },
  payments: { icon: 'balance', label: () => tr("Payments"), description: () => tr("When someone asks you to settle up, or a group owner confirms a payment made to you") },
  renamed: { icon: 'tag', label: () => tr("Group name changes"), description: () => tr("When a group you're in is renamed") },
};

type Load = { state: 'loading' } | { state: 'failed'; offline: boolean } | { state: 'ready'; prefs: NotificationPrefs };

export function NotificationChoices() {
  const app = useAppData();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [saving, setSaving] = useState<Partial<Record<NotificationTopic, boolean>>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const signedIn = app.cloudConfigured && !!app.uid;

  const fetchPrefs = useCallback(async (isLive: () => boolean) => {
    const r = await app.actions.getNotificationPrefs();
    if (!isLive()) return;
    setLoad(r.ok ? { state: 'ready', prefs: r.value } : { state: 'failed', offline: r.code === 'OFFLINE' });
  }, [app.actions]);

  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    void Promise.resolve().then(() => fetchPrefs(() => live));
    return () => { live = false; };
  }, [signedIn, fetchPrefs]);
  const retry = () => { setLoad({ state: 'loading' }); void fetchPrefs(() => true); };

  if (!app.cloudConfigured) return null;
  if (!app.uid) return <Notice tone="info">{tr("Alert choices are available once this phone has an account: create or join a group, or sign in from Account.")}</Notice>;
  if (load.state === 'loading') return <Body muted>{tr("Loading your alert choices…")}</Body>;
  if (load.state === 'failed') {
    return <>
      <Notice tone="warn">{load.offline ? tr("You're offline. Connect to the internet to see or change your alert choices.") : tr("Couldn't load your alert choices. Try again.")}</Notice>
      <Button title={tr("Try again")} tone="secondary" size="sm" onPress={retry} testID="notification-prefs-retry" />
    </>;
  }

  const prefs = load.prefs;
  async function toggle(topic: NotificationTopic) {
    const next = !prefs[topic];
    setSaveError(null);
    setSaving((s) => ({ ...s, [topic]: true }));
    setLoad((l) => (l.state === 'ready' ? { state: 'ready', prefs: { ...l.prefs, [topic]: next } } : l));
    const r = await app.actions.setNotificationPrefs({ [topic]: next });
    setSaving((s) => ({ ...s, [topic]: false }));
    // Take only this topic from the reply: replies to two quick taps can arrive out of order.
    if (r.ok) setLoad((l) => (l.state === 'ready' ? { state: 'ready', prefs: { ...l.prefs, [topic]: r.value[topic] } } : l));
    else {
      setLoad((l) => (l.state === 'ready' ? { state: 'ready', prefs: { ...l.prefs, [topic]: !next } } : l));
      setSaveError(r.code === 'OFFLINE' ? tr("You're offline, so that change wasn't saved. Try again when you're connected.") : tr("That change wasn't saved. Try again."));
    }
  }

  return <>
    <ListGroup title={tr("Alerts to get")}>
      {NOTIFICATION_TOPICS.map((topic) => (
        <ListRow key={topic} icon={ROWS[topic].icon} label={ROWS[topic].label()} description={ROWS[topic].description()}
          checked={prefs[topic]} busy={!!saving[topic]} onPress={() => { void toggle(topic); }} testID={`notify-${topic}`} />
      ))}
    </ListGroup>
    {saveError ? <ErrorText testID="notification-prefs-error">{saveError}</ErrorText> : null}
    <Body muted small>{tr("These choices belong to your account and apply on every phone you use. Changes waiting for your approval, their reminders, and a notice that your access to a group ended are always sent.")}</Body>
  </>;
}
