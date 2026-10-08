// @firebase/auth lists its web typings first in "exports", so TypeScript
// never sees the React Native build's extra export even with the
// `react-native` condition. Metro does load the RN build at runtime (ADR-001).
import type { Persistence, ReactNativeAsyncStorage } from '@firebase/auth';

declare module '@firebase/auth' {
  export function getReactNativePersistence(storage: ReactNativeAsyncStorage): Persistence;
}
