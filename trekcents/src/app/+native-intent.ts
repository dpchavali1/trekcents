// Expo Router system-intent bridge for Share to MoniSplit.
// Android only for this branch: iOS receiving remains disabled because Expo's
// SDK 57 receiver is experimental and opens the containing app from the share
// extension, which Expo documents as not officially supported by Apple.
export async function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  try {
    const url = new URL(path);
    if (url.hostname === 'expo-sharing') return '/share';
    return path;
  } catch {
    return '/';
  }
}
