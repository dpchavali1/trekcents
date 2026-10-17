// expo-notifications wiring for ./push (Android FCM).
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import type { PushPlatform } from './push';

// The in-app banner covers join events in the foreground, so don't also show a system notification for those; show anything else.
Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const show = n.request.content.data?.kind !== 'joined';
    return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: false, shouldSetBadge: false };
  },
});

export const nativePush: PushPlatform = {
  ensureChannel: async () => {
    await Notifications.setNotificationChannelAsync('default', { name: 'Group activity', importance: AndroidImportance.DEFAULT });
  },
  permitted: async (ask) => {
    const cur = await Notifications.getPermissionsAsync();
    if (cur.granted) return true;
    if (!ask || !cur.canAskAgain) return false;
    return (await Notifications.requestPermissionsAsync()).granted;
  },
  token: async () => {
    const t = await Notifications.getDevicePushTokenAsync();
    return typeof t.data === 'string' ? t.data : null;
  },
  onTokenChange: (cb) => {
    const sub = Notifications.addPushTokenListener((t) => typeof t.data === 'string' && cb(t.data));
    return () => sub.remove();
  },
};

// Tapping a notification hands over its opaque reference; the caller asks the server which group (if any) it opens
// for the signed-in account. Pushes carry no group ID (identity isolation item 10), so a notification meant for a
// previous account on this phone opens nothing.
// Also handles the tap that launched the app from a killed state (once per process).
let coldStartHandled = false;
export function onNotificationOpen(open: (ref: string) => void): () => void {
  const refOf = (r: Notifications.NotificationResponse | null | undefined) => r?.notification.request.content.data?.ref;
  if (!coldStartHandled) {
    coldStartHandled = true;
    void Promise.resolve(Notifications.getLastNotificationResponse()).then((r) => {
      const ref = refOf(r);
      if (typeof ref === 'string') open(ref);
    }).catch(() => undefined);
  }
  const sub = Notifications.addNotificationResponseReceivedListener((r) => {
    const ref = refOf(r);
    if (typeof ref === 'string') open(ref);
  });
  return () => sub.remove();
}

// Identity change: notifications already in the tray belonged to the previous account.
export const dismissNotifications = (): Promise<void> => Notifications.dismissAllNotificationsAsync();
