import { useLocalSearchParams } from 'expo-router';
import React from 'react';
import { InboxReviewScreen } from '../../features/inbox/InboxReviewScreen';

export default function InboxReviewRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <InboxReviewScreen captureId={id} />;
}
