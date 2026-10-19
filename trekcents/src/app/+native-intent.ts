// Expo Router system-intent bridge for Share to MoniSplit and home-screen quick actions.
// Android only for this branch: iOS receiving remains disabled because Expo's
// SDK 57 receiver is experimental and opens the containing app from the share
// extension, which Expo documents as not officially supported by Apple.
import { quickActionPath } from '../share/quickActions';

export async function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  try {
    const url = new URL(path);
    if (url.hostname === 'expo-sharing') return '/share';
    // monisplit://scan | paste | inbox, sent by the launcher shortcuts. Anything else falls through.
    if (url.protocol === 'monisplit:') {
      const target = quickActionPath(url.hostname);
      if (target) return target;
    }
    return path;
  } catch {
    return '/';
  }
}
