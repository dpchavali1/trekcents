// iOS only: thin wrapper over the local Expo module in modules/monisplit-share, which owns the App
// Group container. Everywhere else (Android, web, Expo Go, tests) this is null and the share
// code falls back to the platform's own receiver.
import { Platform } from 'react-native';
import type { PendingFile, ShareBridge } from './shareInbox';

interface NativeShare {
  publishSnapshot(json: string): Promise<void>;
  clearSnapshot(): Promise<void>;
  clearAll(): Promise<void>;
  listPending(): Promise<PendingFile[]>;
  copyAttachment(id: string, destFileUri: string): Promise<boolean>;
  deletePending(id: string): Promise<void>;
  writeOwnerBinding(uidHash: string): Promise<void>;
  clearOwnerBinding(): Promise<void>;
}

function load(): NativeShare | null {
  if (Platform.OS !== 'ios') return null;
  try {
    // Lazy so a build without the module (Expo Go) simply has no share extension support.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { requireOptionalNativeModule } = require('expo') as typeof import('expo');
    return requireOptionalNativeModule<NativeShare>('MoniSplitShare');
  } catch {
    return null;
  }
}

let cached: ShareBridge | null | undefined;

export function getShareBridge(): ShareBridge | null {
  if (cached === undefined) {
    const native = load();
    cached = native
      ? {
          publishSnapshot: (json) => native.publishSnapshot(json),
          clearSnapshot: () => native.clearSnapshot(),
          clearAll: () => native.clearAll(),
          listPending: () => native.listPending(),
          copyAttachment: (id, dest) => native.copyAttachment(id, dest),
          deletePending: (id) => native.deletePending(id),
          writeOwnerBinding: (h) => native.writeOwnerBinding(h),
          clearOwnerBinding: () => native.clearOwnerBinding(),
        }
      : null;
  }
  return cached;
}
