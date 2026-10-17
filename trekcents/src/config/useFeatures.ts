// Re-renders the calling component when the remote kill list changes, so `isEnabled` read during render is
// current. Phone and web share this. A form already open keeps working: each one also checks its own draft
// (e.g. an existing split by shares stays editable) and only the entry points disappear.
import { useSyncExternalStore } from 'react';
import { featuresVersion, subscribeFeatures } from './features';

export function useFeatures(): void {
  useSyncExternalStore(subscribeFeatures, featuresVersion, featuresVersion);
}
