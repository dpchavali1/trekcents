import React, { useEffect, useState } from 'react';
import { BackHandler } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider } from './src/theme';
import { loadGroups, rememberGroup, forgetGroup } from './src/store';
import Home from './src/screens/Home';
import NewGroup from './src/screens/NewGroup';
import JoinGroup from './src/screens/JoinGroup';
import GroupScreen from './src/screens/GroupScreen';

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

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <StatusBar style="auto" />
        <Root />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
