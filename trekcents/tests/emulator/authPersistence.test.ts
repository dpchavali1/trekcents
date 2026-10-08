// AT-039 (moved from T04): an anonymous session survives an app restart
// because Auth is initialised with explicit React Native persistence.
// Runs the RN build of firebase/auth against the Auth emulator; "restart"
// = delete the app and initialise it again over the same AsyncStorage.
// Still owed: the same check on a real Android/iOS dev build.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { deleteApp, initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getReactNativePersistence,
  initializeAuth,
  signInAnonymously,
} from 'firebase/auth';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const options = { apiKey: 'demo-key', projectId: 'demo-trekcents', appId: '1:0:web:0' };

async function boot() {
  const app = initializeApp(options, 'restart-test');
  const auth = initializeAuth(app, { persistence: getReactNativePersistence(AsyncStorage) });
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
  await auth.authStateReady();
  return { app, auth };
}

test('AT-039 anonymous uid is the same after restart', async () => {
  const first = await boot();
  expect(first.auth.currentUser).toBeNull();
  const { user } = await signInAnonymously(first.auth);
  await deleteApp(first.app); // process ends; only AsyncStorage remains

  const second = await boot();
  expect(second.auth.currentUser?.uid).toBe(user.uid);
  expect(second.auth.currentUser?.isAnonymous).toBe(true);
  await deleteApp(second.app);
});

test('control: without the stored session a restart has no user', async () => {
  await AsyncStorage.clear();
  const { app, auth } = await boot();
  expect(auth.currentUser).toBeNull();
  await deleteApp(app);
});
