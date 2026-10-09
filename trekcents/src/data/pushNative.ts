// expo-notifications wiring for ./push (Android FCM).
import * as Notifications from 'expo-notifications';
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
    await Notifications.setNotificationChannelAsync('default', { name: 'Group activity', importance: Notifications.AndroidImportance.DEFAULT });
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

// Tapping a notification opens its group.
// Also handles the tap that launched the app from a killed state (once per process).
let coldStartHandled = false;
export function onNotificationOpen(open: (groupId: string) => void): () => void {
  if (!coldStartHandled) {
    coldStartHandled = true;
    void Promise.resolve(Notifications.getLastNotificationResponse()).then((r) => {
      const g = r?.notification.request.content.data?.groupId;
      if (typeof g === 'string') open(g);
    }).catch(() => undefined);
  }
  const sub = Notifications.addNotificationResponseReceivedListener((r) => {
    const g = r.notification.request.content.data?.groupId;
    if (typeof g === 'string') open(g);
  });
  return () => sub.remove();
}
