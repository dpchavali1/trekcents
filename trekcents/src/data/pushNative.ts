// expo-notifications wiring for ./push (Android FCM).
import * as Notifications from 'expo-notifications';
import type { PushPlatform } from './push';

// The in-app banner covers the foreground, so don't also show a system notification then.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false }),
});

export const nativePush: PushPlatform = {
  ensureChannel: async () => {
    await Notifications.setNotificationChannelAsync('default', { name: 'Group activity', importance: Notifications.AndroidImportance.DEFAULT });
  },
  permitted: async () => {
    const cur = await Notifications.getPermissionsAsync();
    if (cur.granted) return true;
    if (!cur.canAskAgain) return false;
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
export function onNotificationOpen(open: (groupId: string) => void): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener((r) => {
    const g = r.notification.request.content.data?.groupId;
    if (typeof g === 'string') open(g);
  });
  return () => sub.remove();
}
