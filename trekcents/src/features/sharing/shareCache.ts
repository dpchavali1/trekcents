// App-cache staging for images copied out of the App Group (iOS). `share-inbox` is the direct-review screen's
// folder (swept when it opens); `share-import` belongs to the Inbox handoff so the two never delete each other's file.
import { Directory, File, Paths } from 'expo-file-system';

export const reviewDir = () => new Directory(Paths.cache, 'share-inbox');
const importDir = () => new Directory(Paths.cache, 'share-import');

// A JPEG/PNG header alone is ~8-12 bytes; anything this small is a truncated copy, not a screenshot.
const MIN_ATTACHMENT_BYTES = 64;

export function verifyAttachment(uri: string): boolean {
  try {
    const f = new File(uri);
    return f.exists && f.size >= MIN_ATTACHMENT_BYTES;
  } catch {
    return false;
  }
}

function cacheFileIn(dir: Directory, id: string): string {
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return new File(dir, `${id}.jpg`).uri;
}

export const reviewCacheFileUri = (id: string) => cacheFileIn(reviewDir(), id);
export const importCacheFileUri = (id: string) => cacheFileIn(importDir(), id);

export function removeCacheFile(uri: string): void {
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // Already gone; the next launch sweeps the folder.
  }
}

export function sweepDir(dir: Directory): void {
  try {
    if (dir.exists) dir.delete();
  } catch {
    // Best effort; the files are app-private cache the OS may purge anyway.
  }
}
export const sweepImportDir = () => sweepDir(importDir());
/** Account switch / deletion: copied screenshots belong to the account that shared them. */
export function sweepShareCaches(): void {
  sweepDir(reviewDir());
  sweepDir(importDir());
}
