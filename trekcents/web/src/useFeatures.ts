// Web copy of src/config/useFeatures: the shared one would import the phone app's React, not this bundle's.
import { useSyncExternalStore } from 'react';
import { featuresVersion, subscribeFeatures } from '../../src/config/features';

export function useFeatures(): void {
  useSyncExternalStore(subscribeFeatures, featuresVersion, featuresVersion);
}
