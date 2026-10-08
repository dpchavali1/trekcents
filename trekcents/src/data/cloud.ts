// Firebase wiring for V2 (ADR-001 item 7). Uses its own named app so V1's
// default app in src/firebase.js keeps working unchanged until cutover.
// Environment is chosen explicitly: EXPO_PUBLIC_FIREBASE_ENV =
// emulator | staging | production. Dev builds default to the emulator;
// release builds with no env get NOT_CONFIGURED, never production by accident.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getApp, getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import {
  connectAuthEmulator,
  getReactNativePersistence,
  initializeAuth,
  signInAnonymously,
  type Auth,
} from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable, type Functions } from 'firebase/functions';
import { firebaseConfig as productionConfig } from '../firebaseConfig';
import type { Call } from './expenseTransport';
import type { SessionDeps } from './session';

export type FirebaseEnv = 'emulator' | 'staging' | 'production';

const APP_NAME = 'trekcents-v2';

// The emulator accepts any API key; `demo-` project ids never reach real servers.
const EMULATOR_CONFIG: FirebaseOptions = {
  apiKey: 'demo-key',
  projectId: 'demo-trekcents',
  appId: '1:000000000000:web:demo',
  storageBucket: 'demo-trekcents.appspot.com',
};

// Owner gate: fill in once the trekcents-staging project exists (PUBLISHING.md).
const STAGING_CONFIG: FirebaseOptions | null = null;

export function selectedEnv(): FirebaseEnv | null {
  const v = process.env.EXPO_PUBLIC_FIREBASE_ENV;
  if (v === 'emulator' || v === 'staging' || v === 'production') return v;
  return __DEV__ ? 'emulator' : null;
}

function configFor(env: FirebaseEnv): FirebaseOptions | null {
  if (env === 'emulator') return EMULATOR_CONFIG;
  if (env === 'staging') return STAGING_CONFIG;
  return productionConfig;
}

export function emulatorHost(): string {
  // Android emulator: 10.0.2.2. Physical device: the dev machine's LAN IP.
  return process.env.EXPO_PUBLIC_FIREBASE_EMULATOR_HOST || '127.0.0.1';
}

interface Cloud {
  env: FirebaseEnv;
  app: FirebaseApp;
  auth: Auth;
  functions: Functions;
  // Read path only (./listeners); every write goes through a callable.
  firestore: Firestore;
}

let cloud: Cloud | null | undefined;

export function getCloud(): Cloud | null {
  if (cloud !== undefined) return cloud;
  const env = selectedEnv();
  const options = env && configFor(env);
  if (!env || !options) return (cloud = null);
  const app = getApps().some((a) => a.name === APP_NAME)
    ? getApp(APP_NAME)
    : initializeApp(options, APP_NAME);
  // Explicit persistence: getAuth() on React Native would keep the session in memory only.
  const auth = initializeAuth(app, { persistence: getReactNativePersistence(AsyncStorage) });
  // Same region as the callables (functions/src/index.ts).
  const functions = getFunctions(app, 'asia-south1');
  const firestore = getFirestore(app);
  if (env === 'emulator') {
    connectAuthEmulator(auth, `http://${emulatorHost()}:9099`, { disableWarnings: true });
    connectFunctionsEmulator(functions, emulatorHost(), 5001);
    connectFirestoreEmulator(firestore, emulatorHost(), 8181); // firebase.json
  }
  return (cloud = { env, app, auth, functions, firestore });
}

export function cloudSessionDeps(): SessionDeps | null {
  const c = getCloud();
  if (!c) return null;
  return {
    currentUid: async () => {
      await c.auth.authStateReady();
      return c.auth.currentUser?.uid ?? null;
    },
    signInAnonymously: async () => (await signInAnonymously(c.auth)).user.uid,
  };
}

// Transport for the sync worker (./expenseTransport). Unlike runCloudCommand
// this never signs in: the worker only runs for an already signed-in uid.
export function cloudCall(): Call | null {
  const c = getCloud();
  if (!c) return null;
  return async (name, data) => (await httpsCallable(c.functions, name)(data)).data;
}
