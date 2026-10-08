import React, { useEffect, useState } from 'react';
import { BackHandler } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { ThemeProvider } from '../theme/legacy';
import { loadGroups, rememberGroup, forgetGroup } from '../store';
import Home from '../screens/Home';
import NewGroup from '../screens/NewGroup';
import JoinGroup from '../screens/JoinGroup';
import GroupScreen from '../screens/GroupScreen';

function Root() {
  const [groups, setGroups] = useState([]);
  const [screen, setScreen] = useState({ name: 'home' });

  useEffect(() => { loadGroups().then(setGroups); }, []);

  // Android back button returns to the group list instead of closing the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (screen.name !== 'home') { setScreen({ name: 'home' }); return true; }
      return false;
    });
    return () => sub.remove();
  }, [screen.name]);

  const open = (g) => { setScreen({ name: 'group', group: g }); };
  const added = async (g) => { setGroups(await rememberGroup(g)); open(g); };

  if (screen.name === 'new') return <NewGroup onBack={() => setScreen({ name: 'home' })} onCreated={added} />;
  if (screen.name === 'join') return <JoinGroup onBack={() => setScreen({ name: 'home' })} onJoined={added} />;
  if (screen.name === 'group') return <GroupScreen group={screen.group} onBack={() => setScreen({ name: 'home' })} />;
  return (
    <Home
      groups={groups}
      onOpen={open}
      onNew={() => setScreen({ name: 'new' })}
      onJoin={() => setScreen({ name: 'join' })}
      onForget={async (code) => setGroups(await forgetGroup(code))}
    />
  );
}

// The V1 app, kept unchanged behind Home's "Groups from the earlier version"
// until the T12 migration and cutover (docs/V2_PHASE0_PLAN.md §6).
export default function LegacyApp() {
  return (
    <ThemeProvider>
      <StatusBar style="auto" />
      <Root />
    </ThemeProvider>
  );
}
