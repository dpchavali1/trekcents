import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { router } from 'expo-router';
import { useAppData, useLive } from '../features/app/AppData';
import { readRecentGroup } from '../share/state';
import { isSample } from '../data/sample';
import { useTheme } from '../theme';

// Target of the "Scan bill" quick action. Scan needs a group, so: the only writable group, else the one
// last added to, else Home, where the Capture menu lets the person pick.
export default function ScanRoute() {
  const app = useAppData();
  const t = useTheme();
  const cards = useLive(async (a) => (a.uid ? a.groups.homeCards(a.uid) : Promise.resolve([])), []);
  useEffect(() => {
    if (cards.value === undefined) return;
    let live = true;
    const targets = cards.value.filter((c) => !c.revoked && c.role !== 'viewer' && !c.archived && !isSample(c.groupId));
    void (async () => {
      const recent = targets.length > 1 && app.uid ? await readRecentGroup(app.uid) : null;
      if (!live) return;
      const pick = targets.length === 1 ? targets[0] : targets.find((c) => c.groupId === recent);
      if (pick) router.replace({ pathname: '/group/[id]', params: { id: pick.groupId, scan: '1' } });
      else router.replace('/');
    })();
    return () => {
      live = false;
    };
  }, [cards.value, app.uid]);
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: t.bg }}>
      <ActivityIndicator color={t.accent} />
    </View>
  );
}
